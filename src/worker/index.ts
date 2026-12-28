import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pool } from "@/db";
import { drainWebhooks, guarded, maintain, sendCampaigns, syncContacts } from "@/server/jobs";

if (existsSync(".env")) process.loadEnvFile(".env");

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => (stopping = true));

async function every(ms: number, name: string, work: (deadline: number) => Promise<unknown>) {
  while (!stopping) {
    const started = Date.now();
    await guarded(name, () => work(started + 10_000));
    await sleep(Math.max(50, ms - (Date.now() - started)));
  }
}

console.log("worker is running");
await Promise.all([
  every(500, "webhooks", drainWebhooks),
  every(1_000, "campaigns", sendCampaigns),
  every(5_000, "syncs", syncContacts),
  every(60_000, "maintenance", maintain),
]);
await pool().end();
