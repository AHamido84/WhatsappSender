import { eq } from "drizzle-orm";
import { after } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { channels, webhookEvents } from "@/db/schema";
import { decrypt, safeEqual, validSignature } from "@/lib/crypto";
import { drainWebhooks } from "@/server/jobs";

type Context = { params: Promise<{ channelId: string }> };

async function findChannel({ params }: Context) {
  const id = z.uuid().safeParse((await params).channelId);
  if (!id.success) return undefined;
  const [channel] = await db.select().from(channels).where(eq(channels.id, id.data));
  return channel;
}

/** ميتا بتتأكد من الرابط مرة عند الربط */
export async function GET(request: Request, context: Context) {
  const query = new URL(request.url).searchParams;
  const channel = await findChannel(context);
  if (!channel || query.get("hub.mode") !== "subscribe" || !safeEqual(query.get("hub.verify_token") ?? "", channel.verifyToken))
    return new Response("Forbidden", { status: 403 });
  return new Response(query.get("hub.challenge") ?? "", { headers: { "content-type": "text/plain" } });
}

export async function POST(request: Request, context: Context) {
  const channel = await findChannel(context);
  if (!channel) return new Response("Not found", { status: 404 });
  const body = await request.text();
  if (!validSignature(body, request.headers.get("x-hub-signature-256"), decrypt(channel.appSecretEnc)))
    return new Response("Bad signature", { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  await db.insert(webhookEvents).values({ channelId: channel.id, payload });
  after(() => drainWebhooks(Date.now() + 20_000));
  return new Response("OK");
}
