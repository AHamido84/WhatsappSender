import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { channels, contactTags, conversations, messages, tags } from "@/db/schema";
import { inboundSchema, readContent, upsertContact, type Inbound, type Tx } from "./inbound";

type Channel = typeof channels.$inferSelect;
type Status = typeof messages.$inferInsert.status;

const PHONE_TAG = "من الموبايل";
/** المحادثات الأقدم من كده بتدخل مقفولة، علشان ما تغرقش الصندوق */
const OPEN_MS = 7 * 86_400_000;
const PLACEHOLDER = "media_placeholder";

const person = z.object({ wa_id: z.string().optional(), user_id: z.string().optional(), username: z.string().optional() });
const echoSchema = z.intersection(inboundSchema, z.object({ to: z.string().optional(), to_user_id: z.string().optional() }));
const contactSchema = z.object({
  action: z.string(),
  contact: z.object({
    full_name: z.string().optional(),
    first_name: z.string().optional(),
    phone_number: z.string().optional(),
    user_id: z.string().optional(),
    username: z.string().optional(),
  }),
});
const threadSchema = z.object({ id: z.string().optional(), context: person.optional(), messages: z.array(z.unknown()) });
const historySchema = z.array(z.object({ threads: z.array(threadSchema).optional() }));
const pastSchema = z.intersection(
  inboundSchema,
  z.object({ to: z.string().optional(), history_context: z.object({ status: z.string().optional() }).optional() }),
);

/** إشعارات الرقم اللي شغال على الموبايل كمان. بترجع true لو الإشعار من النوع ده */
export async function handlePhoneApp(tx: Tx, channel: Channel, field: string, value: Record<string, unknown>) {
  if (field === "smb_message_echoes") {
    for (const item of z.array(echoSchema).parse(value.message_echoes ?? [])) {
      const target = { phone: digits(item.to), waUserId: item.to_user_id };
      await store(tx, channel, target, undefined, [{ message: item, out: true, status: "sent" }], true);
    }
    return true;
  }
  if (field === "smb_app_state_sync") {
    await saveContacts(tx, channel, z.array(contactSchema).parse(value.state_sync ?? []));
    return true;
  }
  if (field === "history") {
    const own = digits(channel.displayPhone);
    for (const { threads = [] } of historySchema.parse(value.history ?? []))
      for (const { id, context, messages: raw } of threads) {
        // رسالة شكلها غريب ما توقفش باقي المحادثة
        const list = raw.flatMap((item) => {
          const { data } = pastSchema.safeParse(item);
          if (!data) return [];
          const out = Boolean(data.to) || digits(data.from) === own;
          return [{ message: data, out, status: out ? PAST[data.history_context?.status ?? ""] ?? ("sent" as const) : ("received" as const) }];
        });
        await store(tx, channel, { phone: digits(context?.wa_id ?? id), waUserId: context?.user_id }, context, list, false);
      }
    return true;
  }
  return false;
}

const PAST: Record<string, Status> = { delivered: "delivered", read: "read", played: "read", error: "failed" };
const digits = (value?: string) => value?.replace(/\D/g, "") || undefined;

async function saveContacts(tx: Tx, channel: Channel, list: z.infer<typeof contactSchema>[]) {
  const { workspaceId } = channel;
  // اللي اتمسح من الموبايل بيفضل هنا، علشان تاريخه وحملاته ما يضيعوش
  const added = list.filter((item) => item.action !== "remove");
  if (!added.length) return;
  const [tag] = await tx
    .insert(tags)
    .values({ workspaceId, name: PHONE_TAG })
    .onConflictDoUpdate({ target: [tags.workspaceId, tags.name], set: { name: sql`excluded.name` } })
    .returning();
  for (const { contact } of added) {
    const phone = digits(contact.phone_number);
    if (!phone && !contact.user_id) continue;
    const saved = await upsertContact(
      tx,
      workspaceId,
      { phone, waUserId: contact.user_id },
      { name: contact.full_name ?? contact.first_name, username: contact.username },
    );
    await tx.insert(contactTags).values({ contactId: saved.id, tagId: tag!.id }).onConflictDoNothing();
  }
}

type Item = { message: Inbound; out: boolean; status: Status };

async function store(
  tx: Tx,
  channel: Channel,
  target: { phone?: string; waUserId?: string },
  profile: { username?: string } | undefined,
  list: Item[],
  live: boolean,
) {
  if (!list.length || (!target.phone && !target.waUserId)) return;
  const { workspaceId } = channel;
  const contact = await upsertContact(tx, workspaceId, target, profile);
  const rows = list
    .map(({ message, out, status }) => ({
      wamid: message.id,
      kind: out ? ("out" as const) : ("in" as const),
      status: status!,
      type: message.type,
      ...(({ body, mediaId, mediaMime }) => ({ body, mediaId, mediaMime }))(message.type === PLACEHOLDER ? { body: "ملف", mediaId: undefined, mediaMime: undefined } : readContent(message)),
      createdAt: message.timestamp ? new Date(Number(message.timestamp) * 1000) : new Date(),
    }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const last = rows.at(-1)!;
  const lastIn = rows.findLast((row) => row.kind === "in")?.createdAt ?? null;
  const preview = last.body.slice(0, 140);
  const newer = sql`excluded.last_message_at >= ${conversations.lastMessageAt}`;
  const [conversation] = await tx
    .insert(conversations)
    .values({
      workspaceId,
      channelId: channel.id,
      contactId: contact.id,
      open: live || Date.now() - last.createdAt.getTime() < OPEN_MS,
      preview,
      lastInboundAt: lastIn,
      lastMessageAt: last.createdAt,
    })
    .onConflictDoUpdate({
      target: [conversations.channelId, conversations.contactId],
      set: {
        preview: sql`case when ${newer} then excluded.preview else ${conversations.preview} end`,
        lastInboundAt: sql`greatest(${conversations.lastInboundAt}, excluded.last_inbound_at)`,
        lastMessageAt: sql`greatest(${conversations.lastMessageAt}, excluded.last_message_at)`,
        // اللي رد من الموبايل قرا المحادثة
        ...(live ? { unread: 0 } : {}),
      },
    })
    .returning();
  const unique = [...new Map(rows.map((row) => [row.wamid, row])).values()];
  for (let start = 0; start < unique.length; start += 500)
    await tx
      .insert(messages)
      .values(unique.slice(start, start + 500).map((row) => ({ ...row, workspaceId, conversationId: conversation!.id })))
      // الصور القديمة بتوصل من غير محتوى الأول، وبعدها إشعار تاني فيه الملف
      .onConflictDoUpdate({
        target: messages.wamid,
        set: { type: sql`excluded.type`, body: sql`excluded.body`, mediaId: sql`excluded.media_id`, mediaMime: sql`excluded.media_mime` },
        setWhere: and(eq(messages.workspaceId, workspaceId), eq(messages.type, PLACEHOLDER)),
      });
}
