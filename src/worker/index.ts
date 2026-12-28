import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { lt } from "drizzle-orm";
import { db, pool } from "@/db";
import { loginAttempts, sessions, webhookEvents } from "@/db/schema";
import { releaseStuck, runCampaigns, startDueCampaigns } from "@/server/campaigns";
import { syncAllChannels } from "@/server/channels";
import { runDueSyncs } from "@/server/syncs";
import { processWebhooks } from "@/server/webhooks";

if (existsSync(".env")) process.loadEnvFile(".env");

const LOCK = 7_240_211;
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));

async function guarded(name: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    console.error(`${name} failed`, error);
  }
}

async function every(ms: number, name: string, work: () => Promise<unknown>) {
  while (!stopping) {
    const started = Date.now();
    await guarded(name, work);
    await sleep(Math.max(50, ms - (Date.now() - started)));
  }
}

async function maintenance() {
  const now = Date.now();
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date(now)));
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, new Date(now - 86_400_000)));
  await db.delete(webhookEvents).where(lt(webhookEvents.processedAt, new Date(now - 30 * 86_400_000)));
  await syncAllChannels();
}

// عامل واحد بس يبعت في نفس الوقت، علشان سرعة الإرسال والحد اليومي يفضلوا مظبوطين
const lock = await pool().connect();
lock.on("error", (error) => {
  console.error("lost the worker lock", error);
  process.exit(1);
});
while (!stopping) {
  const { rows } = await lock.query<{ ok: boolean }>("select pg_try_advisory_lock($1) as ok", [LOCK]);
  if (rows[0]?.ok) break;
  await sleep(5_000);
}

console.log("worker is running");
await Promise.all([
  every(500, "webhooks", () => processWebhooks()),
  every(1_000, "campaigns", async () => {
    await releaseStuck();
    await startDueCampaigns();
    await runCampaigns();
  }),
  every(5_000, "syncs", () => runDueSyncs()),
  every(3_600_000, "maintenance", maintenance),
]);
lock.release();
await pool().end();
