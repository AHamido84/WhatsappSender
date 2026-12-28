import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type Db } from "@/db";
import {
  autoRules,
  campaigns,
  channels,
  contacts,
  contactTags,
  conversations,
  messages,
  recipients,
  templates,
  webhookEvents,
} from "@/db/schema";
import { consentIntent, matchesKeyword } from "@/lib/opt-out";
import { sendReply } from "./conversations";
import { advise } from "./meta";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Channel = typeof channels.$inferSelect;

const media = z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional(), filename: z.string().optional() });
const title = z.object({ title: z.string() });

const inboundSchema = z.object({
  id: z.string(),
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  type: z.string(),
  timestamp: z.string().optional(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({ button_reply: title.optional(), list_reply: title.optional() }).optional(),
  reaction: z.object({ emoji: z.string().optional() }).optional(),
  location: z.object({ latitude: z.number(), longitude: z.number(), name: z.string().optional() }).optional(),
  image: media.optional(),
  video: media.optional(),
  audio: media.optional(),
  document: media.optional(),
  sticker: media.optional(),
  system: z
    .object({
      type: z.string().optional(),
      wa_id: z.string().optional(),
      user_id: z.string().optional(),
      previous_user_id: z.string().optional(),
    })
    .optional(),
});

const statusSchema = z.object({
  id: z.string(),
  status: z.string(),
  biz_opaque_callback_data: z.string().optional(),
  recipient_id: z.string().optional(),
  recipient_user_id: z.string().optional(),
  errors: z.array(z.object({ code: z.number(), title: z.string().optional() })).optional(),
});

const valueSchema = z.looseObject({
  metadata: z.object({ phone_number_id: z.string() }).optional(),
  contacts: z
    .array(
      z.object({
        wa_id: z.string().optional(),
        user_id: z.string().optional(),
        profile: z.object({ name: z.string().optional(), username: z.string().optional() }).optional(),
      }),
    )
    .optional(),
  messages: z.array(inboundSchema).optional(),
  statuses: z.array(statusSchema).optional(),
  user_preferences: z
    .array(z.object({ wa_id: z.string().optional(), user_id: z.string().optional(), category: z.string(), value: z.string() }))
    .optional(),
});

const payloadSchema = z.object({
  entry: z.array(z.object({ id: z.string(), changes: z.array(z.object({ field: z.string(), value: valueSchema })) })),
});

type Inbound = z.infer<typeof inboundSchema>;
type Status = z.infer<typeof statusSchema>;
type Reply = { workspaceId: string; conversationId: string; body: string };

const waiting = (now: Date) => and(isNull(webhookEvents.processedAt), lte(webhookEvents.nextAttemptAt, now));

export async function pendingWebhooks() {
  const rows = await db.select({ id: webhookEvents.id }).from(webhookEvents).where(waiting(new Date())).limit(1);
  return rows.length > 0;
}

export async function processWebhooks(now = new Date()) {
  const events = await db
    .select()
    .from(webhookEvents)
    .where(waiting(now))
    .orderBy(asc(webhookEvents.receivedAt))
    .limit(50);
  for (const event of events) {
    try {
      const replies = await db.transaction(async (tx) => {
        const [ours] = await tx
          .select({ id: webhookEvents.id })
          .from(webhookEvents)
          .where(and(eq(webhookEvents.id, event.id), isNull(webhookEvents.processedAt)))
          .for("update", { skipLocked: true });
        if (!ours) return [];
        const result = await handleEvent(tx, event.channelId, event.payload);
        await tx.update(webhookEvents).set({ processedAt: new Date(), error: null }).where(eq(webhookEvents.id, event.id));
        return result;
      });
      // الرد التلقائي بعد حفظ الإشعار، علشان إعادة المعالجة ما تبعتش مرتين
      for (const reply of replies) await sendReply(reply.workspaceId, reply.conversationId, reply.body, null);
    } catch (error) {
      const attempts = event.attempts + 1;
      console.error("webhook event failed", event.id, error);
      await db
        .update(webhookEvents)
        .set({
          attempts,
          error: String(error).slice(0, 500),
          nextAttemptAt: new Date(Date.now() + 2 ** attempts * 5_000),
          // بعد 8 محاولات نسيبه مسجل بالخطأ من غير ما يعطل غيره
          ...(attempts >= 8 ? { processedAt: new Date() } : {}),
        })
        .where(and(eq(webhookEvents.id, event.id), isNull(webhookEvents.processedAt)));
    }
  }
  return events.length;
}

async function handleEvent(tx: Tx, channelId: string, raw: unknown): Promise<Reply[]> {
  const payload = payloadSchema.parse(raw);
  const [owner] = await tx.select().from(channels).where(eq(channels.id, channelId));
  if (!owner) return [];
  const replies: Reply[] = [];

  for (const entry of payload.entry) {
    if (entry.id !== owner.wabaId) continue;
    for (const { field, value } of entry.changes) {
      if (value.metadata) {
        // نفس الحساب ممكن يكون عليه أرقام لأكتر من شركة، والإشعارات كلها بتيجي على رابط واحد
        const [channel] = await tx
          .select()
          .from(channels)
          .where(
            and(
              eq(channels.phoneNumberId, value.metadata.phone_number_id),
              eq(channels.wabaId, owner.wabaId),
            ),
          );
        if (!channel) continue;
        for (const status of value.statuses ?? []) await handleStatus(tx, channel, status);
        for (const message of value.messages ?? []) {
          const profile = value.contacts?.find(
            (item) =>
              (message.from_user_id && item.user_id === message.from_user_id) || (message.from && item.wa_id === message.from),
          )?.profile;
          const reply = await handleInbound(tx, channel, message, profile);
          if (reply) replies.push(reply);
        }
        for (const preference of value.user_preferences ?? []) {
          if (preference.category !== "marketing_messages") continue;
          const contact = await findContact(tx, channel.workspaceId, preference.wa_id, preference.user_id);
          if (contact)
            await setConsent(tx, contact.id, preference.value === "stop" ? "opted_out" : "subscribed", "إعدادات واتساب عند العميل");
        }
      } else await handleAccountUpdate(tx, owner, field, value);
    }
  }
  return replies;
}

async function handleAccountUpdate(tx: Tx, owner: Channel, field: string, value: Record<string, unknown>) {
  const account = eq(channels.wabaId, owner.wabaId);
  if (field === "message_template_status_update" && value.event)
    await tx
      .update(templates)
      .set({ status: String(value.event) })
      .where(
        and(
          eq(templates.wabaId, owner.wabaId),
          eq(templates.metaId, String(value.message_template_id)),
        ),
      );
  if (field === "business_capability_update") {
    const limit = value.max_daily_conversations_per_business;
    if (typeof limit === "number") await tx.update(channels).set({ dailyLimit: limit < 0 ? null : limit }).where(account);
  }
}

const setConsent = (tx: Tx, contactId: string, consent: "subscribed" | "opted_out", source: string) =>
  tx.update(contacts).set({ consent, consentSource: source, consentAt: new Date() }).where(eq(contacts.id, contactId));

async function findContact(tx: Tx, workspaceId: string, phone?: string, waUserId?: string) {
  if (!phone && !waUserId) return null;
  const rows = await tx
    .select()
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, workspaceId),
        or(phone ? eq(contacts.phone, phone) : undefined, waUserId ? eq(contacts.waUserId, waUserId) : undefined),
      ),
    );
  // صف الرقم أولى من صف المعرّف
  return rows.find((row) => phone && row.phone === phone) ?? rows[0] ?? null;
}

async function upsertContact(
  tx: Tx,
  workspaceId: string,
  message: Inbound,
  profile: { name?: string; username?: string } | undefined,
) {
  const phone = message.from;
  const waUserId = message.from_user_id;
  const existing = await findContact(tx, workspaceId, phone, waUserId);
  if (!existing) {
    const [created] = await tx
      .insert(contacts)
      .values({ workspaceId, phone, waUserId, username: profile?.username, name: profile?.name ?? "" })
      .returning();
    return created!;
  }
  if (waUserId && existing.waUserId !== waUserId)
    await tx
      .update(contacts)
      .set({ waUserId: null })
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.waUserId, waUserId), ne(contacts.id, existing.id)));
  await tx
    .update(contacts)
    .set({
      phone: existing.phone ?? phone,
      waUserId: waUserId ?? existing.waUserId,
      username: profile?.username ?? existing.username,
      name: existing.name || (profile?.name ?? ""),
    })
    .where(eq(contacts.id, existing.id));
  return existing;
}

const LABELS: Record<string, string> = {
  image: "صورة",
  video: "فيديو",
  audio: "رسالة صوتية",
  document: "ملف",
  sticker: "ملصق",
  contacts: "جهة اتصال",
  order: "طلب من الكتالوج",
};

function readContent(message: Inbound) {
  const file = message.image ?? message.video ?? message.audio ?? message.document ?? message.sticker;
  const spoken =
    message.text?.body ??
    message.button?.text ??
    message.interactive?.button_reply?.title ??
    message.interactive?.list_reply?.title;
  const place = message.location;
  const body =
    spoken ??
    file?.caption ??
    file?.filename ??
    (place ? `https://maps.google.com/?q=${place.latitude},${place.longitude}` : undefined) ??
    (message.reaction ? `تفاعل ${message.reaction.emoji ?? ""}`.trim() : undefined) ??
    LABELS[message.type] ??
    "رسالة من نوع غير مدعوم";
  return { body, spoken, mediaId: file?.id, mediaMime: file?.mime_type };
}

async function handleInbound(
  tx: Tx,
  channel: Channel,
  message: Inbound,
  profile: { name?: string; username?: string } | undefined,
): Promise<Reply | null> {
  const { workspaceId } = channel;
  if (message.type === "system") {
    await handleIdentityChange(tx, workspaceId, message);
    return null;
  }
  if (!message.from && !message.from_user_id) return null;

  const [seen] = await tx.select({ id: messages.id }).from(messages).where(eq(messages.wamid, message.id));
  if (seen) return null;

  const contact = await upsertContact(tx, workspaceId, message, profile);
  const receivedAt = message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date();
  const content = readContent(message);

  const [previous] = await tx
    .select({ lastInboundAt: conversations.lastInboundAt })
    .from(conversations)
    .where(and(eq(conversations.channelId, channel.id), eq(conversations.contactId, contact.id)));
  const [conversation] = await tx
    .insert(conversations)
    .values({
      workspaceId,
      channelId: channel.id,
      contactId: contact.id,
      unread: 1,
      preview: content.body.slice(0, 140),
      lastInboundAt: receivedAt,
      lastMessageAt: receivedAt,
    })
    .onConflictDoUpdate({
      target: [conversations.channelId, conversations.contactId],
      set: {
        open: true,
        unread: sql`${conversations.unread} + 1`,
        preview: content.body.slice(0, 140),
        lastInboundAt: sql`greatest(${conversations.lastInboundAt}, excluded.last_inbound_at)`,
        lastMessageAt: sql`greatest(${conversations.lastMessageAt}, excluded.last_message_at)`,
      },
    })
    .returning();
  await tx.insert(messages).values({
    workspaceId,
    conversationId: conversation!.id,
    kind: "in",
    status: "received",
    wamid: message.id,
    type: message.type,
    body: content.body,
    mediaId: content.mediaId,
    mediaMime: content.mediaMime,
    createdAt: receivedAt,
  });

  // الرد بيتحسب لآخر حملة وصلت للعميل خلال أسبوع
  const [lastCampaign] = await tx
    .select({ id: recipients.id, repliedAt: recipients.repliedAt })
    .from(recipients)
    .where(
      and(
        eq(recipients.contactId, contact.id),
        eq(recipients.channelId, channel.id),
        inArray(recipients.status, ["sent", "delivered", "read"]),
        sql`${recipients.sentAt} > now() - interval '7 days'`,
      ),
    )
    .orderBy(desc(recipients.sentAt))
    .limit(1);
  if (lastCampaign && !lastCampaign.repliedAt)
    await tx.update(recipients).set({ repliedAt: receivedAt }).where(eq(recipients.id, lastCampaign.id));

  const reply = (body: string) => ({ workspaceId, conversationId: conversation!.id, body });
  if (content.spoken) {
    const intent = consentIntent(content.spoken);
    if (intent === "stop") {
      await setConsent(tx, contact.id, "opted_out", "رسالة من العميل");
      return reply("تم إيقاف الرسايل التسويقية. لو حبيت ترجع ابعت كلمة اشتراك.");
    }
    if (intent === "start") {
      await setConsent(tx, contact.id, "subscribed", "رسالة من العميل");
      return reply("تم تفعيل اشتراكك. لو حبيت توقف الرسايل ابعت كلمة إيقاف.");
    }
  }

  if (message.type === "reaction") return null;
  const rules = await tx
    .select()
    .from(autoRules)
    .where(and(eq(autoRules.workspaceId, workspaceId), eq(autoRules.active, true)))
    .orderBy(asc(autoRules.createdAt));
  const rule =
    rules.find((item) => item.trigger === "keyword" && content.spoken && matchesKeyword(content.spoken, item.keywords)) ??
    (previous?.lastInboundAt ? undefined : rules.find((item) => item.trigger === "first_message"));
  if (!rule) return null;
  if (rule.tagId) await tx.insert(contactTags).values({ contactId: contact.id, tagId: rule.tagId }).onConflictDoNothing();
  return reply(rule.reply);
}

/** العميل غيّر رقمه أو معرّفه */
async function handleIdentityChange(tx: Tx, workspaceId: string, message: Inbound) {
  const change = message.system;
  if (!change) return;
  const contact = await findContact(tx, workspaceId, message.from, change.previous_user_id);
  if (!contact) return;
  const taken = await findContact(tx, workspaceId, change.wa_id, change.user_id);
  if (taken && taken.id !== contact.id) return;
  await tx
    .update(contacts)
    .set({ phone: change.wa_id ?? contact.phone, waUserId: change.user_id ?? contact.waUserId })
    .where(eq(contacts.id, contact.id));
}

const RANK: Record<string, number> = { pending: 0, queued: 0, sending: 0, failed: 1, sent: 2, delivered: 3, read: 4 };
const isUuid = (value: string) => z.guid().safeParse(value).success;

async function handleStatus(tx: Tx, channel: Channel, status: Status) {
  const next = status.status === "played" ? "read" : status.status;
  if (next !== "sent" && next !== "delivered" && next !== "read" && next !== "failed") return;
  const reference = status.biz_opaque_callback_data;
  const [message] = await tx
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, channel.workspaceId),
        or(eq(messages.wamid, status.id), reference && isUuid(reference) ? eq(messages.id, reference) : undefined),
      ),
    )
    .for("update");
  if (!message) return;

  const failure = status.errors?.[0];
  const advice = next === "failed" ? advise(failure?.code ?? 0, failure?.title) : null;
  // الإشعارات ممكن توصل بترتيب غلط: الحالة تتقدم بس، والفشل ما يلغيش توصيل مؤكد
  const allowed = next === "failed" ? RANK[message.status]! < 3 : RANK[message.status]! < RANK[next]!;
  if (allowed)
    await tx
      .update(messages)
      .set({ status: next, wamid: status.id, error: advice?.text ?? null })
      .where(eq(messages.id, message.id));

  const [recipient] = await tx.select().from(recipients).where(eq(recipients.messageId, message.id)).for("update");
  if (!recipient || !allowed) return;
  await tx
    .update(recipients)
    .set({
      status: next,
      sentAt: recipient.sentAt ?? new Date(),
      errorCode: failure?.code ?? null,
      error: advice?.text ?? null,
    })
    .where(eq(recipients.id, recipient.id));
  if (failure?.code === 131050) await setConsent(tx, recipient.contactId, "opted_out", "إعدادات واتساب عند العميل");
  if (advice?.action === "pause") {
    await tx
      .update(campaigns)
      .set({ status: "paused", pauseReason: advice.text, waitReason: null })
      .where(and(eq(campaigns.id, recipient.campaignId), eq(campaigns.status, "running")));
    await tx.update(channels).set({ lastError: advice.text }).where(eq(channels.id, channel.id));
  }
}
