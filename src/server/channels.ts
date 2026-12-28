import { and, eq, notInArray } from "drizzle-orm";
import { db } from "@/db";
import { channels, templates } from "@/db/schema";
import { decrypt, encrypt, randomToken } from "@/lib/crypto";
import { findPhone, listTemplates, MetaError, parseLimit, subscribeWebhook } from "./meta";

export const webhookUrl = (channelId: string) =>
  `${(process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "")}/api/webhooks/${channelId}`;

type Channel = typeof channels.$inferSelect;

export async function connectChannel(
  workspaceId: string,
  input: { wabaId: string; phoneNumberId: string; accessToken: string; appSecret: string },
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
    lastError: null,
  };
  const [channel] = existing
    ? await db.update(channels).set(values).where(eq(channels.id, existing.id)).returning()
    : await db
        .insert(channels)
        .values({ ...values, workspaceId, phoneNumberId: input.phoneNumberId, verifyToken: randomToken() })
        .returning();
  await syncTemplates(channel!);
  await connectWebhook(channel!);
  return channel!;
}

/** ميتا بتنادي الرابط فورًا للتأكد منه، فلازم يكون https وشغال على الإنترنت */
export async function connectWebhook(channel: Channel) {
  try {
    await subscribeWebhook(decrypt(channel.accessTokenEnc), channel.wabaId, webhookUrl(channel.id), channel.verifyToken);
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
