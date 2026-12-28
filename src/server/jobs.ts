import { setTimeout as sleep } from "node:timers/promises";
import { lt } from "drizzle-orm";
import { db } from "@/db";
import { loginAttempts, sessions, webhookEvents } from "@/db/schema";
import { releaseStuck, runCampaigns, startDueCampaigns } from "./campaigns";
import { syncAllChannels } from "./channels";
import { takeLease, withLease } from "./lease";
import { runDueSync } from "./syncs";
import { pendingWebhooks, processWebhooks } from "./webhooks";

const LEASE_SECONDS = 90;
const ROUND_MS = 1_000;
const IDLE_ROUNDS = 3;

/** بيعالج إشعارات ميتا بالترتيب لحد ما تخلص أو الوقت يخلص */
export async function drainWebhooks(deadline: number) {
  // لو إشعار وصل واحنا بنقفل، صاحبه لقى الحجز مشغول ومشي، فلازم نبص تاني بعد ما نسيب الحجز
  while (Date.now() < deadline && (await pendingWebhooks())) {
    const ours = await withLease("webhooks", LEASE_SECONDS, async (keep) => {
      while (Date.now() < deadline && (await processWebhooks())) if (!(await keep())) return;
    });
    if (!ours) return;
  }
}

/** دورة كل ثانية، علشان perSecond يفضل مظبوط. بيقف لوحده لو مفيش حاجة تتبعت */
export async function sendCampaigns(deadline: number) {
  await withLease("campaigns", LEASE_SECONDS, async (keep) => {
    await releaseStuck();
    for (let idle = 0; idle < IDLE_ROUNDS && Date.now() < deadline; ) {
      const started = Date.now();
      await startDueCampaigns();
      idle = (await runCampaigns()) ? 0 : idle + 1;
      if (!(await keep())) return;
      await sleep(Math.max(0, ROUND_MS - (Date.now() - started)));
    }
  });
}

export async function syncContacts(deadline: number) {
  while (Date.now() < deadline && (await runDueSync()));
}

/** مرة في الساعة: الحجز بيفضل ساعة كاملة */
export async function maintain() {
  if (!(await takeLease("maintenance", 3_600))) return;
  const now = Date.now();
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date(now)));
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, new Date(now - 86_400_000)));
  await db.delete(webhookEvents).where(lt(webhookEvents.processedAt, new Date(now - 7 * 86_400_000)));
  await syncAllChannels();
}

export async function guarded(name: string, work: () => Promise<unknown>) {
  try {
    await work();
  } catch (error) {
    console.error(`${name} failed`, error);
  }
}

/** كل الشغل اللي مستني، في وقت محدود. ده اللي بيشتغل على الاستضافة اللي مفيهاش برنامج دايم */
export async function runJobs(ms: number) {
  const deadline = Date.now() + ms;
  await Promise.all([
    guarded("webhooks", () => drainWebhooks(deadline)),
    guarded("campaigns", () => sendCampaigns(deadline)),
    guarded("syncs", () => syncContacts(deadline)),
    guarded("maintenance", maintain),
  ]);
}
