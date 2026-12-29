import { and, eq, ne, or } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { contacts } from "@/db/schema";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const media = z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional(), filename: z.string().optional() });
const title = z.object({ title: z.string() });

export const inboundSchema = z.object({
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

export type Inbound = z.infer<typeof inboundSchema>;

export async function findContact(tx: Tx, workspaceId: string, phone?: string, waUserId?: string) {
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

export async function upsertContact(
  tx: Tx,
  workspaceId: string,
  { phone, waUserId }: { phone?: string; waUserId?: string },
  profile: { name?: string; username?: string } | undefined,
) {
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

export function readContent(message: Inbound) {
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
