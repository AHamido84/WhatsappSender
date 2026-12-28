import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { channels, conversations, messages } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { companiesOf, currentUser } from "@/server/auth";
import { downloadMedia, MetaError } from "@/server/meta";

const INLINE = /^(image\/(jpeg|png|webp|gif)|video\/(mp4|3gpp)|audio\/(aac|mp4|mpeg|amr|ogg))$/;

export async function GET(_: Request, { params }: { params: Promise<{ messageId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const id = z.uuid().safeParse((await params).messageId);
  if (!id.success) return new Response("Not found", { status: 404 });
  const [row] = await db
    .select({ message: messages, token: channels.accessTokenEnc })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .innerJoin(channels, eq(channels.id, conversations.channelId))
    .where(eq(messages.id, id.data));
  if (!row?.message.mediaId || !(await companiesOf(user, row.message.workspaceId)).length) return new Response("Not found", { status: 404 });
  const mime = (row.message.mediaMime ?? "").split(";")[0]!.trim();
  const inline = INLINE.test(mime);
  try {
    // الملف جاي من عميل، فأي نوع غير الصور والصوت والفيديو بيتحمل بس وما يتفتحش في الصفحة
    return new Response(await downloadMedia(decrypt(row.token), row.message.mediaId), {
      headers: {
        "content-type": inline ? mime : "application/octet-stream",
        "content-disposition": inline ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(row.message.body || "file")}`,
        "cache-control": "private, max-age=3600",
      },
    });
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    return new Response("Media unavailable", { status: 502 });
  }
}
