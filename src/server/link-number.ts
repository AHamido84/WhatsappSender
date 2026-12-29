import { decrypt, encrypt } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { activateChannel, connectChannel, importFromPhone } from "./channels";
import { assignedAccounts, clearPhoneCallback, exchangeCode, inspectToken, listPhones, MetaError, phoneCallbacks, tokenApp } from "./meta";
import { getMetaApp } from "./meta-app";

export type NextStep = {
  sealed: string;
  phones: { id: string; label: string }[];
  /** برنامج تاني بيستقبل رسايل الرقم ده من نفس التطبيق، والربط هينقلها لنا */
  receiver?: string;
};
export type LinkResult = { phone: string; error?: string } | NextStep;

type Grant = {
  workspaceId: string;
  token: string;
  appSecret: string;
  expiresAt: string | null;
  accounts: string[];
  importPhone: boolean;
  until: number;
};
const grantUntil = () => Date.now() + 15 * 60_000;

/** بعد تسجيل الدخول بفيسبوك: مفتاح دايم للشركة، وبعدها الرقم والقوالب واستقبال الرسايل */
export async function completeSignup(
  workspaceId: string,
  input: { code: string; wabaId?: string; phoneNumberId?: string; importPhone?: boolean },
): Promise<LinkResult> {
  const app = await getMetaApp();
  if (!app) throw new MetaError("تسجيل الدخول بفيسبوك لسه مش متفعّل", 0, 400);
  const { token, expiresAt } = await exchangeCode(app, input.code);
  const accounts = input.wabaId ? [input.wabaId] : (await inspectToken(app, token)).accounts;
  return link(
    { workspaceId, token, appSecret: app.appSecret, expiresAt: expiresAt?.toISOString() ?? null, accounts, importPhone: input.importPhone ?? false, until: grantUntil() },
    input.phoneNumberId,
  );
}

/** مفتاح من تطبيق الشركة نفسها عند ميتا. كل اللي غير المفتاح والسر بنسأل ميتا عليه */
export async function linkWithToken(
  workspaceId: string,
  input: { token: string; appSecret: string; wabaId?: string; phoneNumberId?: string },
): Promise<LinkResult> {
  const { token, appSecret } = input;
  let appId: string;
  try {
    appId = await tokenApp(token);
  } catch (error) {
    if (error instanceof MetaError && error.code === 190) throw new MetaError("المفتاح غلط أو انتهى. اعمل مفتاح جديد وانسخه كامل", 190, 400);
    throw error;
  }
  let details: Awaited<ReturnType<typeof inspectToken>>;
  try {
    details = await inspectToken({ appId, appSecret }, token);
  } catch (error) {
    if (error instanceof MetaError && error.httpStatus >= 400 && error.httpStatus < 500)
      throw new MetaError(`الـ App secret مش بتاع التطبيق اللي طلّع المفتاح (App ID: ${appId})`, error.code, 400);
    throw error;
  }
  if (!details.valid) throw new MetaError("المفتاح انتهى. اعمل مفتاح جديد", 190, 400);
  const missing = ["whatsapp_business_management", "whatsapp_business_messaging"].filter((scope) => !details.scopes.includes(scope));
  if (missing.length) throw new MetaError(`المفتاح ناقصه صلاحية ${missing.join(" و")}. اعمل مفتاح جديد وعلّم عليها`, 0, 400);

  let accounts = input.wabaId ? [input.wabaId] : details.accounts;
  if (!accounts.length)
    try {
      accounts = await assignedAccounts(token);
    } catch (error) {
      // مفتاح شخص مش System user مالوش القايمة دي
      if (!(error instanceof MetaError) || error.httpStatus === 0 || error.httpStatus >= 500) throw error;
    }
  if (!accounts.length) throw new MetaError("المفتاح مش شايف أي حساب واتساب. اعمل Assign لحساب واتساب للـ System user وجرب تاني", 0, 404);
  return link(
    { workspaceId, token, appSecret, expiresAt: details.expiresAt?.toISOString() ?? null, accounts, importPhone: false, until: grantUntil() },
    input.phoneNumberId,
  );
}

/** المفتاح بيرجع للمتصفح مشفر لحد ما المدير يختار الرقم أو يوافق على نقل الاستقبال */
export async function continueLink(workspaceId: string, input: { sealed: string; phoneNumberId: string; takeOver?: boolean }) {
  let grant: Grant | null = null;
  try {
    grant = JSON.parse(decrypt(input.sealed)) as Grant;
  } catch {}
  if (!grant || grant.workspaceId !== workspaceId || !(grant.until > Date.now()))
    throw new MetaError("الاختيار ده انتهى، ابدأ الربط من جديد", 0, 400);
  return link(grant, input.phoneNumberId, input.takeOver);
}

/** المفتاح ممكن يكون شايف حسابات مالوش صلاحية يقرا أرقامها، فبنكمل بالباقي */
async function readablePhones({ token, accounts }: Grant) {
  const lists = await Promise.allSettled(accounts.map(async (wabaId) => (await listPhones(token, wabaId)).map((phone) => ({ ...phone, wabaId }))));
  const failed = lists.find((list) => list.status === "rejected");
  if (failed && lists.every((list) => list.status === "rejected")) throw failed.reason;
  return lists.flatMap((list) => (list.status === "fulfilled" ? list.value : []));
}

async function link(grant: Grant, phoneNumberId?: string, takeOver = false): Promise<LinkResult> {
  const phones = (await readablePhones(grant)).filter((phone) => !phoneNumberId || phone.id === phoneNumberId);
  if (!phones.length) throw new MetaError("مفيش رقم واتساب على الحساب اللي اخترته. ضيف رقم وجرب تاني", 0, 404);
  const next = (receiver?: string): NextStep => ({
    sealed: encrypt(JSON.stringify(grant)),
    phones: phones.map((phone) => ({ id: phone.id, label: `${phone.verified_name} ${phone.display_phone_number}` })),
    receiver,
  });
  if (phones.length > 1) return next();

  const [target] = phones as [(typeof phones)[number]];
  const callbacks = await phoneCallbacks(grant.token, target.id);
  const current = callbacks.phone ?? callbacks.account ?? callbacks.app;
  if (current && !current.startsWith(`${appUrl()}/`) && !takeOver) return next(new URL(current).host);

  const channel = await connectChannel(grant.workspaceId, {
    wabaId: target.wabaId,
    phoneNumberId: target.id,
    accessToken: grant.token,
    appSecret: grant.appSecret,
    tokenExpiresAt: grant.expiresAt ? new Date(grant.expiresAt) : null,
  });
  // رابط الرقم أولويته أعلى من رابط الحساب اللي لسه مركبينه
  if (callbacks.phone && channel.webhookOk) await clearPhoneCallback(grant.token, target.id);
  const phone = channel.displayPhone;
  if (channel.needsRegister) return { phone, ...(await activateChannel(channel)) };
  const imported = channel.onPhoneApp && grant.importPhone ? await importFromPhone(channel) : {};
  return { phone, ...(channel.webhookOk ? imported : { error: "استقبال الرسايل مش شغال، والسبب مكتوب تحت الرقم" }) };
}
