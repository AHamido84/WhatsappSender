import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { campaigns, channels, contacts, conversations, memberships, messages, recipients, templates, users, webhookEvents, workspaces } from "@/db/schema";
import { companyFromPath } from "@/lib/company";
import { companiesOf, teamOf } from "@/server/auth";
import { runCampaigns, startDueCampaigns } from "@/server/campaigns";
import { connectChannel } from "@/server/channels";
import { companyIssues, companyStats } from "@/server/company-stats";
import { processWebhooks } from "@/server/webhooks";
import { DEMO, DEMO_NUMBERS, startMock } from "../scripts/mock-server";

let mock: Awaited<ReturnType<typeof startMock>>;
beforeAll(async () => {
  mock = await startMock(0, { webhookDelay: null });
  process.env.META_GRAPH_URL = mock.url;
});
afterAll(async () => {
  await mock.close();
  await pool().end();
});
beforeEach(async () => {
  await db.execute(sql`truncate workspaces, users cascade`);
  mock.state.sent.length = 0;
});

const addCompany = async (name: string, price: string | null = "0.05") =>
  (await db.insert(workspaces).values({ name, sendFromHour: 0, sendToHour: 0, marketingPrice: price }).returning())[0]!.id;
const addUser = async (email: string, owner = false) => (await db.insert(users).values({ name: email, email, owner, passwordHash: "x" }).returning())[0]!;
const connect = (workspaceId: string, number: (typeof DEMO_NUMBERS)[number]) =>
  connectChannel(workspaceId, { wabaId: number.wabaId, phoneNumberId: number.id, accessToken: DEMO.token, appSecret: DEMO.appSecret });
const names = (list: Awaited<ReturnType<typeof companiesOf>>) => list.map((item) => `${item.workspace.name}:${item.role}`);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** حملة خلصت بنتايج محددة */
async function finished(workspaceId: string, channel: typeof channels.$inferSelect, results: Partial<typeof recipients.$inferInsert>[]) {
  const [template] = await db.insert(templates).values({ workspaceId, wabaId: channel.wabaId, metaId: crypto.randomUUID(), name: crypto.randomUUID(), language: "ar", category: "MARKETING", status: "APPROVED", components: [] }).returning();
  const [campaign] = await db.insert(campaigns).values({ workspaceId, channelId: channel.id, templateId: template!.id, name: "c", audience: { type: "all", attr: null, excludeTagIds: [] }, variables: {}, status: "done", startAt: new Date() }).returning();
  for (const result of results) {
    const [contact] = await db.insert(contacts).values({ workspaceId, phone: String(Math.random()).slice(2, 14), consent: "subscribed" }).returning();
    await db.insert(recipients).values({ campaignId: campaign!.id, contactId: contact!.id, channelId: channel.id, ...result });
  }
  return campaign!.id;
}

describe("who sees which company", () => {
  it("limits people to their companies, and shows owners all of them", async () => {
    const [a, b] = [await addCompany("أ"), await addCompany("ب")];
    const [owner, client, nobody] = [await addUser("o", true), await addUser("c"), await addUser("n")];
    await db.insert(memberships).values({ userId: client.id, workspaceId: a, role: "admin" });
    expect(names(await companiesOf(owner))).toEqual(["أ:owner", "ب:owner"]);
    expect(names(await companiesOf(client))).toEqual(["أ:admin"]);
    expect(await companiesOf(client, b)).toEqual([]);
    expect(await companiesOf(nobody)).toEqual([]);
    expect((await teamOf(a)).map((person) => person.email)).toEqual(["o", "c"]);
    expect((await teamOf(b)).map((person) => person.email)).toEqual(["o"]);
  });
  it("reads the company only from a well formed address", () => {
    const id = "3f2b8c1e-0a4d-4c5e-9b7f-112233445566";
    expect(companyFromPath(`/c/${id}/inbox`)).toBe(id);
    expect(companyFromPath(`/c/${id}`)).toBe(id);
    expect(companyFromPath(`/c/${id}x/inbox`)).toBeNull();
    expect(companyFromPath("/team")).toBeNull();
  });
});

describe("keeping companies apart", () => {
  it("sends each campaign from its own number to its own people", async () => {
    const [a, b] = [await addCompany("أ"), await addCompany("ب")];
    const [one, two] = [await connect(a, DEMO_NUMBERS[0]!), await connect(b, DEMO_NUMBERS[1]!)];
    // نفس العميل عند الشركتين، وموافق عند واحدة بس
    await db.insert(contacts).values([
      { workspaceId: a, phone: "201001234561", consent: "subscribed" },
      { workspaceId: b, phone: "201001234561", consent: "opted_out" },
      { workspaceId: b, phone: "201001234562", consent: "subscribed" },
    ]);
    const all = await db.select().from(templates);
    for (const channel of [one, two]) {
      const template = all.find((item) => item.workspaceId === channel.workspaceId && item.name === "winter_offer")!;
      const text = { source: "text" as const, value: channel.verifiedName, fallback: "" };
      await db.insert(campaigns).values({ workspaceId: channel.workspaceId, channelId: channel.id, templateId: template.id, name: "c", audience: { type: "all", attr: null, excludeTagIds: [] }, variables: { "body:1": text, "body:2": text, "body:3": text, "button:1": text }, status: "scheduled", startAt: new Date() });
    }
    await startDueCampaigns();
    await runCampaigns(new Date(Date.now() + 1000));
    const sent = mock.state.sent.map((message) => [message.to, JSON.stringify(message.template).includes("معرض الندى")]).sort();
    expect(sent).toEqual([["201001234561", true], ["201001234562", false]]);
  });

  it("routes replies to the right company when two share one WhatsApp account", async () => {
    const [a, b] = [await addCompany("أ"), await addCompany("ب")];
    await connect(a, DEMO_NUMBERS[2]!);
    // آخر رقم اتربط هو اللي ميتا بتبعت على رابطه لكل أرقام الحساب
    const last = await connect(b, DEMO_NUMBERS[3]!);
    await db.insert(webhookEvents).values({
      channelId: last.id,
      payload: { entry: [{ id: DEMO_NUMBERS[2]!.wabaId, changes: [{ field: "messages", value: { metadata: { phone_number_id: DEMO_NUMBERS[2]!.id }, messages: [{ id: "m", from: "201001234561", type: "text", text: { body: "سلام" } }] } }] }] },
    });
    await processWebhooks(new Date(Date.now() + 1000));
    expect((await db.select().from(conversations)).map((row) => row.workspaceId)).toEqual([a]);
  });

  it("refuses a number that belongs to another company", async () => {
    await connect(await addCompany("أ"), DEMO_NUMBERS[0]!);
    await expect(connect(await addCompany("ب"), DEMO_NUMBERS[0]!)).rejects.toThrow("شركة تانية");
  });
});

describe("comparing companies", () => {
  it("counts results per company and per period", async () => {
    const [a, b, empty] = [await addCompany("أ"), await addCompany("ب", null), await addCompany("ج")];
    const [one, two] = [await connect(a, DEMO_NUMBERS[0]!), await connect(b, DEMO_NUMBERS[1]!)];
    await finished(a, one, [
      { status: "read", sentAt: daysAgo(2), repliedAt: daysAgo(2) },
      { status: "read", sentAt: daysAgo(2) },
      { status: "delivered", sentAt: daysAgo(2) },
      { status: "delivered", sentAt: daysAgo(2), repliedAt: daysAgo(1) },
      { status: "sent", sentAt: daysAgo(2) },
      { status: "failed", claimedAt: daysAgo(2), sentAt: null },
      { status: "skipped", claimedAt: daysAgo(2) },
      { status: "read", sentAt: daysAgo(10) },
      { status: "read", sentAt: daysAgo(20), repliedAt: daysAgo(20) },
    ]);
    await finished(b, two, [{ status: "delivered", sentAt: daysAgo(1) }]);
    const [first, second, third] = await companyStats([a, b, empty], 7);
    expect(first).toMatchObject({ sent: 1, delivered: 1, read: 1, replied: 2, failed: 1, reached: 4, opened: 3, campaigns: 1, unpriced: 0, before: { reached: 1, replied: 0 } });
    expect(first!.cost).toBeCloseTo(0.2);
    expect(second).toMatchObject({ reached: 1, unpriced: 1, cost: 0 });
    expect(third).toMatchObject({ reached: 0, contacts: 0, replyMinutes: null });
    expect(await companyStats([], 7)).toEqual([]);
  });

  it("measures how fast people answer, ignoring automatic replies", async () => {
    const a = await addCompany("أ");
    const channel = await connect(a, DEMO_NUMBERS[0]!);
    const agent = await addUser("agent");
    const [contact] = await db.insert(contacts).values({ workspaceId: a, phone: "201001234561" }).returning();
    const [conversation] = await db.insert(conversations).values({ workspaceId: a, channelId: channel.id, contactId: contact!.id }).returning();
    const say = (kind: "in" | "out", minute: number, sentBy: string | null = null) => ({ workspaceId: a, conversationId: conversation!.id, kind, status: "sent" as const, type: "text", sentBy, createdAt: new Date(daysAgo(1).getTime() + minute * 60_000) });
    await db.insert(messages).values([say("in", 0), say("out", 1), say("in", 5), say("out", 30, agent.id), say("out", 31, agent.id), say("in", 100), say("out", 110, agent.id)]);
    // 30 دقيقة من أول سؤال، و10 في التاني
    expect((await companyStats([a], 7))[0]!.replyMinutes).toBeCloseTo(20);
  });

  it("lists what blocks each company", async () => {
    const [a, b] = [await addCompany("أ"), await addCompany("ب")];
    const channel = await connect(a, DEMO_NUMBERS[0]!);
    const id = await finished(a, channel, []);
    await db.execute(sql`update channels set last_error = 'مفتاح منتهي', quality_rating = 'RED'`);
    await db.execute(sql`update campaigns set status = 'paused', pause_reason = 'الدفع' where id = ${id}`);
    const issues = await companyIssues([a, b]);
    expect(issues.filter((issue) => issue.id === a).map((issue) => issue.href).sort()).toEqual([`/campaigns/${id}`, "/settings", "/settings"]);
    expect(issues.filter((issue) => issue.id === b).map((issue) => issue.text)).toEqual(["لسه مفيش رقم واتساب مربوط"]);
    expect(await companyIssues([b])).toHaveLength(1);
  });
});
