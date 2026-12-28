import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, test } from "vitest";
import { POST } from "@/app/api/jobs/route";
import { db, pool } from "@/db";
import { campaigns, channels, leases, syncs, templates, webhookEvents, workspaces } from "@/db/schema";
import { encrypt } from "@/lib/crypto";
import { drainWebhooks } from "@/server/jobs";
import { takeLease, withLease } from "@/server/lease";
import { runDueSync } from "@/server/syncs";

const due = async (at = "2026-01-01T10:01:30Z") =>
  (await db.execute<{ due: boolean }>(sql`select work_is_due(${at}::timestamptz) as due`)).rows[0]!.due;

let workspaceId: string;
let channelId: string;

beforeEach(async () => {
  await db.delete(workspaces);
  await db.delete(leases);
  await takeLease("maintenance", 3_600);
  const [workspace] = await db.insert(workspaces).values({ name: "شركة" }).returning();
  workspaceId = workspace!.id;
  const [channel] = await db
    .insert(channels)
    .values({
      workspaceId, wabaId: "w-jobs", phoneNumberId: "p-jobs", displayPhone: "1", verifiedName: "x",
      accessTokenEnc: encrypt("t"), appSecretEnc: encrypt("s"), verifyToken: "v",
    })
    .returning();
  channelId = channel!.id;
});
afterAll(() => pool().end());

test("only one runner holds a lease, and an expired one can be taken", async () => {
  const holder = await takeLease("a", 60);
  expect(holder).toBeTruthy();
  expect(await takeLease("a", 60)).toBeNull();
  expect(await takeLease("a", 60, holder!)).toBe(holder);
  await db.update(leases).set({ until: new Date(Date.now() - 1000) }).where(eq(leases.name, "a"));
  expect(await takeLease("a", 60)).toBeTruthy();
});

test("a lease is released even when the work fails, and a lost one is reported", async () => {
  await expect(withLease("b", 60, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  let kept = true;
  await withLease("b", 60, async (keep) => {
    await db.update(leases).set({ holder: crypto.randomUUID() }).where(eq(leases.name, "b"));
    kept = await keep();
  });
  expect(kept).toBe(false);
});

test("the site is only woken when something is waiting", async () => {
  expect(await due()).toBe(false);

  const [event] = await db
    .insert(webhookEvents)
    .values({ channelId, payload: { entry: [] }, nextAttemptAt: new Date("2026-01-01T00:00:00Z") })
    .returning();
  expect(await due()).toBe(true);
  await db.delete(webhookEvents).where(eq(webhookEvents.id, event!.id));

  const [template] = await db
    .insert(templates)
    .values({
      workspaceId, wabaId: "w-jobs", metaId: "1", name: "t", language: "ar", category: "MARKETING",
      status: "APPROVED", components: [], syncedAt: new Date(),
    })
    .returning();
  const [campaign] = await db
    .insert(campaigns)
    .values({
      workspaceId, channelId, templateId: template!.id, name: "c", audience: {} as never, variables: {},
      status: "scheduled", startAt: new Date("2026-01-01T10:05:00Z"),
    })
    .returning();
  expect(await due()).toBe(false);
  expect(await due("2026-01-01T10:06:30Z")).toBe(true);

  const set = (values: Partial<typeof campaigns.$inferInsert>) =>
    db.update(campaigns).set(values).where(eq(campaigns.id, campaign!.id));
  await set({ status: "running" });
  expect(await due()).toBe(true);
  await set({ waitReason: "بره ساعات الإرسال" });
  expect(await due()).toBe(false);
  expect(await due("2026-01-01T10:05:04Z")).toBe(true);

  await set({ waitReason: null });
  await db.insert(leases).values({ name: "campaigns", holder: crypto.randomUUID(), until: new Date("2026-01-01T11:00:00Z") });
  expect(await due()).toBe(false);
  await set({ status: "paused" });

  await db.update(leases).set({ until: new Date("2025-12-31T00:00:00Z") }).where(eq(leases.name, "maintenance"));
  expect(await due()).toBe(true);
});

test("runners working at the same time handle each notification once", async () => {
  await db.insert(webhookEvents).values(
    Array.from({ length: 120 }, (_, i) => ({
      channelId,
      payload: {
        entry: [{
          id: "w-jobs",
          changes: [{
            field: "messages",
            value: {
              metadata: { phone_number_id: "p-jobs" },
              messages: [{ id: `wamid.jobs.${i}`, from: "201000000001", type: "text", text: { body: `رسالة ${i}` } }],
            },
          }],
        }],
      },
    })),
  );
  const deadline = Date.now() + 15_000;
  await Promise.all(Array.from({ length: 4 }, () => drainWebhooks(deadline)));
  const [events] = (await db.execute<{ left: number }>(sql`select count(*)::int as left from webhook_events where processed_at is null`)).rows;
  expect(events!.left).toBe(0);
  const [talk] = (await db.execute<{ unread: number }>(sql`select unread from conversations where workspace_id = ${workspaceId}`)).rows;
  expect(talk!.unread).toBe(120);
});

test("two runners never pick the same sync", async () => {
  await db.insert(syncs).values({
    workspaceId, name: "s", kind: "google_sheet", remoteId: "x", secretEnc: encrypt("{}"), columns: [], active: true,
    nextRunAt: new Date(0),
  });
  const picked = await Promise.all([runDueSync(), runDueSync()]);
  expect(picked.filter(Boolean)).toHaveLength(1);
});

test("the jobs address refuses strangers", async () => {
  const call = (authorization?: string) =>
    POST(new Request("https://x.test/api/jobs", { method: "POST", headers: authorization ? { authorization } : {} }));
  expect((await call()).status).toBe(401);
  expect((await call("Bearer nope")).status).toBe(401);
});
