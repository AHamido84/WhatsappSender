import { eq } from "drizzle-orm";
import { db } from "@/db";
import { channels, metaApp } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { activateChannel, connectChannel, importFromPhone } from "./channels";
import { exchangeCode, listPhones, MetaError, readApp, sharedAccounts } from "./meta";

export const appWebhookUrl = () => `${appUrl()}/api/webhooks/app`;

export async function getMetaApp() {
  const [row] = await db.select().from(metaApp);
  return row ? { appId: row.appId, name: row.name, configId: row.configId, appSecret: decrypt(row.appSecretEnc) } : null;
}

/** السر الفاضي معناه سيب القديم */
export async function saveMetaApp(input: { appId: string; appSecret: string; configId: string }) {
  const before = await getMetaApp();
  const appSecret = input.appSecret || (before?.appId === input.appId ? before.appSecret : "");
  if (!appSecret) throw new MetaError("اكتب سر التطبيق (App secret)", 0, 400);
  const { name } = await readApp({ appId: input.appId, appSecret });
  const values = { appId: input.appId, name, configId: input.configId, appSecretEnc: encrypt(appSecret), updatedAt: new Date() };
  await db.transaction(async (tx) => {
    await tx.insert(metaApp).values({ id: 1, ...values }).onConflictDoUpdate({ target: metaApp.id, set: values });
    // لو السر اتغير عند ميتا، الأرقام المربوطة بنفس التطبيق لازم تتأكد من الإشعارات بالسر الجديد
    if (before?.appId === input.appId && before.appSecret !== appSecret)
      for (const channel of await tx.select().from(channels))
        if (decrypt(channel.appSecretEnc) === before.appSecret)
          await tx.update(channels).set({ appSecretEnc: encrypt(appSecret) }).where(eq(channels.id, channel.id));
  });
  return name;
}

export type PhoneChoice = { id: string; label: string };
export type SignupResult = { phone: string; error?: string } | { sealed: string; phones: PhoneChoice[] };

type Grant = { workspaceId: string; token: string; expiresAt: string | null; accounts: string[]; importPhone: boolean; until: number };

/** بعد تسجيل الدخول بفيسبوك: مفتاح دايم للشركة، وبعدها الرقم والقوالب واستقبال الرسايل */
export async function completeSignup(
  workspaceId: string,
  input: { code: string; wabaId?: string; phoneNumberId?: string; importPhone?: boolean },
): Promise<SignupResult> {
  const app = await getMetaApp();
  if (!app) throw new MetaError("تسجيل الدخول بفيسبوك لسه مش متفعّل", 0, 400);
  const { token, expiresAt } = await exchangeCode(app, input.code);
  const accounts = input.wabaId ? [input.wabaId] : await sharedAccounts(app, token);
  return link({ workspaceId, token, expiresAt: expiresAt?.toISOString() ?? null, accounts, importPhone: input.importPhone ?? false, until: Date.now() + 15 * 60_000 }, input.phoneNumberId);
}

/** الكود بيتستخدم مرة واحدة، فالمفتاح بيرجع للمتصفح مشفر لحد ما المدير يختار الرقم */
export async function chooseSignupPhone(workspaceId: string, sealed: string, phoneNumberId: string) {
  let grant: Grant | null = null;
  try {
    grant = JSON.parse(decrypt(sealed)) as Grant;
  } catch {}
  if (!grant || grant.workspaceId !== workspaceId || !(grant.until > Date.now()))
    throw new MetaError("الاختيار ده انتهى، سجّل الدخول من جديد", 0, 400);
  return link(grant, phoneNumberId);
}

async function link(grant: Grant, phoneNumberId?: string): Promise<SignupResult> {
  const lists = await Promise.all(
    grant.accounts.map(async (wabaId) => (await listPhones(grant.token, wabaId)).map((phone) => ({ ...phone, wabaId }))),
  );
  const phones = lists.flat().filter((phone) => !phoneNumberId || phone.id === phoneNumberId);
  if (!phones.length) throw new MetaError("مفيش رقم واتساب على الحساب اللي اخترته. ضيف رقم وجرب تاني", 0, 404);
  if (phones.length > 1)
    return {
      sealed: encrypt(JSON.stringify(grant)),
      phones: phones.map((phone) => ({ id: phone.id, label: `${phone.verified_name} ${phone.display_phone_number}` })),
    };
  const app = await getMetaApp();
  const channel = await connectChannel(grant.workspaceId, {
    wabaId: phones[0]!.wabaId,
    phoneNumberId: phones[0]!.id,
    accessToken: grant.token,
    appSecret: app!.appSecret,
    tokenExpiresAt: grant.expiresAt ? new Date(grant.expiresAt) : null,
  });
  const phone = channel.displayPhone;
  if (channel.needsRegister) return { phone, ...(await activateChannel(channel)) };
  return { phone, ...(channel.onPhoneApp && grant.importPhone ? await importFromPhone(channel) : {}) };
}
