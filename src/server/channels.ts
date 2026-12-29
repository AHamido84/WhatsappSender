import { randomInt } from "node:crypto";
import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { channels, templates } from "@/db/schema";
import { decrypt, encrypt, randomToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { ensureAppWebhook, findPhone, listTemplates, MetaError, parseLimit, registerPhone, requestPhoneImport, subscribeWebhook, tokenApp, type PhoneImport } from "./meta";

export const webhookUrl = (channelId: string) =>
  `${appUrl()}/api/webhooks/${channelId}`;

type Channel = typeof channels.$inferSelect;

/** حالات الرقم اللي معناها إنه مش مسجل على Cloud API */
const UNREGISTERED = ["PENDING", "DISCONNECTED", "UNVERIFIED"];

export async function connectChannel(
  workspaceId: string,
  input: { wabaId: string; phoneNumberId: string; accessToken: string; appSecret: string; tokenExpiresAt?: Date | null },
) {
  const phone = await findPhone(input.accessToken, input.wabaId, input.phoneNumberId);
  if (!phone) throw new MetaError("الرقم ده مش موجود جوه حساب واتساب للأعمال اللي كتبته", 0, 404);
  const [existing] = await db.select().from(channels).where(eq(channels.phoneNumberId, input.phoneNumberId));
  if (existing && existing.workspaceId !== workspaceId) throw new MetaError("الرقم ده مربوط بشركة تانية", 0, 409);

  const values = {
    wabaId: input.wabaId,
    displayPhone: phone.display_phone_number,
    verifiedName: phone.verified_name,
    qualityRating: phone.quality_rating ?? null,
    dailyLimit: parseLimit(phone.whatsapp_business_manager_messaging_limit),
    accessTokenEnc: encrypt(input.accessToken),
    appSecretEnc: encrypt(input.appSecret),
    tokenExpiresAt: input.tokenExpiresAt ?? null,
    // الرقم اللي على الموبايل متسجل أصلًا، وتسجيله من جديد ممنوع
    needsRegister: !phone.is_on_biz_app && UNREGISTERED.includes(phone.status ?? ""),
    onPhoneApp: phone.is_on_biz_app ?? false,
    // بعد فصل الرقم وربطه من جديد بس، ميتا بتسمح بالسحب تاني
    phoneImports: existing?.onPhoneApp && existing.webhookOk ? existing.phoneImports : [],
    lastError: null,
  };
  const [channel] = existing
    ? await db.update(channels).set(values).where(eq(channels.id, existing.id)).returning()
    : await db
        .insert(channels)
        .values({ ...values, workspaceId, phoneNumberId: input.phoneNumberId, verifyToken: randomToken() })
        .returning();
  await syncTemplates(channel!);
  const webhookOk = await connectWebhook(channel!);
  return { ...channel!, webhookOk };
}

const REGISTER_ERRORS: Record<number, string> = {
  133005: "الرقم عليه رمز تحقق بخطوتين من قبل كده. اكتب الرمز ده علشان يتفعّل",
  133006: "ميتا لسه ما اتأكدتش من الرقم. أكّده من WhatsApp Manager وبعدها فعّله",
  133008: "الرمز اتكتب غلط كتير. استنى شوية وجرب تاني",
  133009: "الرمز اتكتب غلط كتير. استنى شوية وجرب تاني",
  133015: "الرقم لسه بيتمسح من مكانه القديم. جرب بعد 5 دقايق",
  133016: "محاولات التفعيل كترت، وميتا وقفتها 72 ساعة",
};

/** من غير رمز بنستخدم اللي حددناه قبل كده، أو رمز جديد، وده بينجح لو الرقم مالوش رمز قديم */
export async function activateChannel(channel: Channel, typed?: string) {
  const pin = typed ?? (channel.pinEnc ? decrypt(channel.pinEnc) : String(randomInt(1_000_000)).padStart(6, "0"));
  const mine = eq(channels.id, channel.id);
  try {
    await registerPhone(decrypt(channel.accessTokenEnc), channel.phoneNumberId, pin);
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    const lastError = REGISTER_ERRORS[error.code] ?? `الرقم ما اتفعّلش: ${error.message}`;
    await db.update(channels).set({ lastError }).where(mine);
    return { error: lastError };
  }
  await db
    .update(channels)
    .set({ needsRegister: false, pinEnc: encrypt(pin), lastError: channel.webhookOk ? null : "استقبال الرسايل مش شغال" })
    .where(mine);
  return {};
}

const IMPORTS: PhoneImport[] = ["smb_app_state_sync", "history"];

/** لازم يتطلبوا خلال 24 ساعة من الربط. اللي نجح ما بيتطلبش تاني */
export async function importFromPhone(channel: Channel) {
  const done = [...channel.phoneImports];
  let error: string | undefined;
  for (const type of IMPORTS.filter((item) => !done.includes(item))) {
    try {
      await requestPhoneImport(decrypt(channel.accessTokenEnc), channel.phoneNumberId, type);
      done.push(type);
    } catch (problem) {
      if (!(problem instanceof MetaError)) throw problem;
      error = problem.message;
    }
  }
  await db.update(channels).set({ phoneImports: done }).where(eq(channels.id, channel.id));
  return error ? { error: `بيانات الموبايل ما اتسحبتش كلها: ${error}` } : {};
}

/** ميتا بتنادي الرابط فورًا للتأكد منه، فلازم يكون https وشغال على الإنترنت */
export async function connectWebhook(channel: Channel) {
  const token = decrypt(channel.accessTokenEnc);
  const url = webhookUrl(channel.id);
  try {
    await ensureAppWebhook({ appId: await tokenApp(token), appSecret: decrypt(channel.appSecretEnc) }, url, channel.verifyToken);
    await subscribeWebhook(token, channel.wabaId, url, channel.verifyToken);
    await db.update(channels).set({ webhookOk: true, lastError: null }).where(eq(channels.id, channel.id));
    return true;
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    await db
      .update(channels)
      .set({ webhookOk: false, lastError: `استقبال الرسايل مش شغال: ${error.message}` })
      .where(eq(channels.id, channel.id));
    return false;
  }
}

export async function syncTemplates(channel: Channel) {
  const remote = await listTemplates(decrypt(channel.accessTokenEnc), channel.wabaId);
  const syncedAt = new Date();
  await db.transaction(async (tx) => {
    for (const item of remote) {
      const values = {
        metaId: item.id,
        category: item.category,
        status: item.status,
        quality: item.quality_score?.score ?? null,
        components: item.components,
        syncedAt,
      };
      await tx
        .insert(templates)
        .values({ ...values, workspaceId: channel.workspaceId, wabaId: channel.wabaId, name: item.name, language: item.language })
        .onConflictDoUpdate({
          target: [templates.workspaceId, templates.wabaId, templates.name, templates.language],
          set: values,
        });
    }
    // اللي اتمسح من ميتا يفضل محفوظ علشان تقارير الحملات القديمة، بس ما يتبعتش
    const ids = remote.map((item) => item.id);
    await tx
      .update(templates)
      .set({ status: "DELETED" })
      .where(
        and(
          eq(templates.workspaceId, channel.workspaceId),
          eq(templates.wabaId, channel.wabaId),
          ids.length ? notInArray(templates.metaId, ids) : undefined,
        ),
      );
    await tx.update(channels).set({ lastSyncedAt: syncedAt }).where(eq(channels.id, channel.id));
  });
  return remote.length;
}

export async function syncAllChannels() {
  for (const channel of await db.select().from(channels)) {
    try {
      const phone = await findPhone(decrypt(channel.accessTokenEnc), channel.wabaId, channel.phoneNumberId);
      if (phone)
        await db
          .update(channels)
          .set({
            qualityRating: phone.quality_rating ?? null,
            dailyLimit: parseLimit(phone.whatsapp_business_manager_messaging_limit),
          })
          .where(eq(channels.id, channel.id));
      await syncTemplates(channel);
    } catch (error) {
      if (!(error instanceof MetaError)) throw error;
      await db.update(channels).set({ lastError: error.message }).where(eq(channels.id, channel.id));
    }
  }
}
