import { inArray } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { channels, webhookEvents } from "@/db/schema";
import { appWebhookToken, safeEqual, validSignature } from "@/lib/crypto";
import { drainWebhooks } from "@/server/jobs";
import { getMetaApp } from "@/server/meta-app";

/** الرابط الأساسي لتطبيق الوكالة. ميتا بتبعت عليه تحديثات القوالب والحدود لكل الشركات */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  if (query.get("hub.mode") !== "subscribe" || !safeEqual(query.get("hub.verify_token") ?? "", appWebhookToken()))
    return new Response("Forbidden", { status: 403 });
  return new Response(query.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
}

const schema = z.object({ entry: z.array(z.looseObject({ id: z.string() })) });

/** إشعارات فصل الحساب entry.id فيها رقم نشاط الوكالة، وحساب العميل جوه waba_info */
const accountOf = (entry: { id: string; changes?: unknown }) =>
  z.array(z.object({ value: z.object({ waba_info: z.object({ waba_id: z.string() }) }) })).min(1).safeParse(entry.changes).data?.[0]?.value.waba_info.waba_id ?? entry.id;

export async function POST(request: Request) {
  const app = await getMetaApp();
  if (!app) return new Response("Not found", { status: 404 });
  const body = await request.text();
  if (!validSignature(body, request.headers.get("x-hub-signature-256"), app.appSecret)) return new Response("Bad signature", { status: 401 });
  let payload: z.infer<typeof schema>;
  try {
    payload = schema.parse(JSON.parse(body));
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const accounts = payload.entry.map(accountOf);
  const known = accounts.length ? await db.select({ id: channels.id, wabaId: channels.wabaId }).from(channels).where(inArray(channels.wabaId, accounts)) : [];
  const events = payload.entry.flatMap((entry) => {
    const channel = known.find((item) => item.wabaId === accountOf(entry));
    return channel ? [{ channelId: channel.id, payload: { entry: [entry] } }] : [];
  });
  if (events.length) {
    await db.insert(webhookEvents).values(events);
    after(() => drainWebhooks(Date.now() + 20_000));
  }
  return new Response("OK");
}
