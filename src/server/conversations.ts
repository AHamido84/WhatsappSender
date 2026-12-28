import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { channels, contacts, conversations, messages } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { advise, MetaError, sendText } from "./meta";

const WINDOW_MS = 86_400_000;

export const windowEnd = (lastInboundAt: Date | null) =>
  lastInboundAt ? new Date(lastInboundAt.getTime() + WINDOW_MS) : null;

export async function ensureConversation(channel: { id: string; workspaceId: string }, contactId: string) {
  const [row] = await db
    .insert(conversations)
    .values({ workspaceId: channel.workspaceId, channelId: channel.id, contactId })
    // تحديث شكلي علشان الصف الموجود يرجع
    .onConflictDoUpdate({
      target: [conversations.channelId, conversations.contactId],
      set: { contactId: sql`excluded.contact_id` },
    })
    .returning();
  return row!;
}

/** رد حر جوه نافذة 24 ساعة. بيرجع رسالة خطأ أو null */
export async function sendReply(
  workspaceId: string,
  conversationId: string,
  body: string,
  sentBy: string | null,
): Promise<string | null> {
  const [row] = await db
    .select({ conversation: conversations, channel: channels, contact: contacts })
    .from(conversations)
    .innerJoin(channels, eq(channels.id, conversations.channelId))
    .innerJoin(contacts, eq(contacts.id, conversations.contactId))
    .where(and(eq(conversations.id, conversationId), eq(conversations.workspaceId, workspaceId)));
  if (!row) return "المحادثة مش موجودة";
  const end = windowEnd(row.conversation.lastInboundAt);
  if (!end || end <= new Date()) return "عدى 24 ساعة على آخر رسالة من العميل، ابعت له قالب";

  const [message] = await db
    .insert(messages)
    .values({ workspaceId, conversationId, kind: "out", status: "pending", type: "text", body, sentBy })
    .returning({ id: messages.id });
  try {
    const wamid = await sendText(
      decrypt(row.channel.accessTokenEnc),
      row.channel.phoneNumberId,
      row.contact,
      message!.id,
      body,
    );
    await db
      .update(messages)
      .set({ wamid, status: sql`case when ${messages.status} = 'pending' then 'sent'::message_status else ${messages.status} end` })
      .where(eq(messages.id, message!.id));
    await db
      .update(conversations)
      .set({ preview: body.slice(0, 140), lastMessageAt: new Date(), ...(sentBy ? { unread: 0 } : {}) })
      .where(eq(conversations.id, conversationId));
    return null;
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    const text = error.ambiguous
      ? "الاتصال انقطع قبل تأكيد ميتا. اتأكد من العميل قبل ما تبعت تاني"
      : advise(error.code, error.message).text;
    await db.update(messages).set({ status: "failed", error: text }).where(eq(messages.id, message!.id));
    return text;
  }
}
