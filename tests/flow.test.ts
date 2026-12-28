import { generateKeyPairSync } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { autoRules, campaigns, channels, contacts, conversations, messages, recipients, syncs, templates, webhookEvents, workspaces } from "@/db/schema";
import { encrypt } from "@/lib/crypto";
import type { Audience, SyncMapping, VariableMap } from "@/lib/types";
import { countAudience } from "@/server/audience";
import { releaseStuck, runCampaigns, startDueCampaigns, WAIT_LIMIT } from "@/server/campaigns";
import { connectChannel } from "@/server/channels";
import { parseContacts, saveContacts } from "@/server/import-contacts";
import { sendReply } from "@/server/conversations";
import { runDueSyncs } from "@/server/syncs";
import { processWebhooks } from "@/server/webhooks";
import { DEMO, startMock, type MockOptions } from "../scripts/mock-server";

const options: MockOptions = { webhookDelay: null };
let mock: Awaited<ReturnType<typeof startMock>>;
let workspaceId: string;
let channel: typeof channels.$inferSelect;

const variables: VariableMap = {
  "body:1": { source: "name", value: "", fallback: "عميلنا" },
  "body:2": { source: "text", value: "20%", fallback: "" },
  "body:3": { source: "text", value: "القاهرة", fallback: "" },
  "button:1": { source: "text", value: "winter", fallback: "" },
};
// ساعة قاعدة البيانات أدق من ساعة JS، فبنسبقها بثانية علشان الصف الجديد يبقى جه وقته
const soon = () => new Date(Date.now() + 1000);
const everyone: Audience = { type: "all", attr: null, excludeTagIds: [] };

beforeAll(async () => {
  mock = await startMock(0, options);
  process.env.META_GRAPH_URL = mock.url;
  process.env.GOOGLE_TOKEN_URL = `${mock.url}/token`;
  process.env.GOOGLE_SHEETS_URL = mock.url;
  process.env.MONDAY_API_URL = `${mock.url}/monday`;
});
afterAll(async () => {
  await mock.close();
  await pool().end();
});
beforeEach(async () => {
  await db.execute(sql`truncate workspaces cascade`);
  mock.state.sent.length = 0;
  options.onSend = undefined;
  const [workspace] = await db.insert(workspaces).values({ name: "t", sendFromHour: 0, sendToHour: 0 }).returning();
  workspaceId = workspace!.id;
  channel = await connectChannel(workspaceId, { wabaId: DEMO.wabaId, phoneNumberId: DEMO.phoneNumberId, accessToken: DEMO.token, appSecret: DEMO.appSecret });
});

async function addContacts(csv: string, agreed = true) {
  await saveContacts(workspaceId, parseContacts(csv, "EG").contacts, { consentSource: agreed ? "test" : null, extraTags: [] });
}
async function launch(audience: Audience = everyone, template = "winter_offer") {
  const [row] = await db.select().from(templates).where(eq(templates.name, template));
  const [campaign] = await db
    .insert(campaigns)
    .values({ workspaceId, channelId: channel.id, templateId: row!.id, name: "c", audience, variables, status: "scheduled", startAt: new Date() })
    .returning();
  await startDueCampaigns();
  return campaign!.id;
}
const campaignOf = async (id: string) => (await db.select().from(campaigns).where(eq(campaigns.id, id)))[0]!;
const recipientsOf = (id: string) => db.select().from(recipients).where(eq(recipients.campaignId, id));
const contactBy = async (phone: string) => (await db.select().from(contacts).where(eq(contacts.phone, phone)))[0]!;
const tagsOf = async (phone: string) =>
  (await db.execute<{ name: string }>(sql`select t.name from tags t join contact_tags ct on ct.tag_id = t.id join contacts c on c.id = ct.contact_id where c.phone = ${phone} order by 1`)).rows.map((row) => row.name);
async function event(value: object, field = "messages") {
  await db.insert(webhookEvents).values({
    channelId: channel.id,
    payload: { entry: [{ id: DEMO.wabaId, changes: [{ field, value: field === "messages" ? { metadata: { phone_number_id: DEMO.phoneNumberId }, ...value } : value }] }] },
  });
  await processWebhooks(soon());
}
const inbound = (from: string, body: string, id = crypto.randomUUID()) =>
  event({ contacts: [{ wa_id: from, profile: { name: "زائر" } }], messages: [{ id, from, type: "text", text: { body } }] });

describe("connecting Meta", () => {
  it("stores secrets encrypted and pulls every page of templates", async () => {
    expect(channel.accessTokenEnc).not.toContain(DEMO.token);
    expect(channel.dailyLimit).toBe(2000);
    expect(await db.select().from(templates)).toHaveLength(3);
  });
  it("refuses a number outside the account", async () => {
    await expect(connectChannel(workspaceId, { wabaId: DEMO.wabaId, phoneNumberId: "1", accessToken: DEMO.token, appSecret: "x" })).rejects.toThrow();
  });
});

describe("campaigns", () => {
  it("sends marketing only to people who agreed, once each", async () => {
    await addContacts("الرقم,الاسم\n01001234561,منى\n01001234562,");
    await addContacts("الرقم\n01001234563", false);
    expect(await countAudience(workspaceId, everyone, "MARKETING")).toEqual({ total: 3, allowed: 2 });
    const id = await launch();
    await runCampaigns(soon());
    await runCampaigns(soon());
    expect(mock.state.sent.map((message) => message.to).sort()).toEqual(["201001234561", "201001234562"]);
    expect((await recipientsOf(id)).map((row) => row.status)).toEqual(["sent", "sent"]);
    expect((await campaignOf(id)).status).toBe("done");
  });

  it("picks people by tag, by field, and leaves out excluded tags", async () => {
    await addContacts("الرقم,الوسوم,المدينة\n01001234561,جملة,طنطا\n01001234562,جملة|موقوف,طنطا\n01001234563,جملة,أسوان\n01001234564,قطاعي,طنطا");
    const ids = new Map((await db.execute<{ id: string; name: string }>(sql`select id, name from tags`)).rows.map((row) => [row.name, row.id]));
    await launch({ type: "tags", tagIds: [ids.get("جملة")!], attr: { key: "المدينة", value: "طنطا" }, excludeTagIds: [ids.get("موقوف")!] });
    await runCampaigns(soon());
    expect(mock.state.sent.map((message) => message.to)).toEqual(["201001234561"]);
  });

  it("pauses instead of burning through the list when Meta blocks the account", async () => {
    await addContacts("الرقم\n01001234561\n01001234562");
    options.onSend = () => ({ status: 400, body: { error: { code: 131042, message: "payment" } } });
    const id = await launch();
    await runCampaigns(soon());
    const campaign = await campaignOf(id);
    expect(campaign.status).toBe("paused");
    expect(campaign.pauseReason).toContain("الدفع");
    expect((await recipientsOf(id)).every((row) => row.status === "queued")).toBe(true);
  });

  it("retries when Meta is busy, without a second message in the thread", async () => {
    await addContacts("الرقم\n01001234561");
    options.onSend = () => ({ status: 429, body: { error: { code: 130429 } } });
    const id = await launch();
    await runCampaigns(soon());
    expect((await recipientsOf(id))[0]).toMatchObject({ status: "queued", attempts: 1 });
    options.onSend = undefined;
    await runCampaigns(new Date(Date.now() + 60_000));
    expect((await recipientsOf(id))[0]!.status).toBe("sent");
    expect(await db.select().from(messages)).toHaveLength(1);
  });

  it("never resends when the connection drops, and trusts a later status", async () => {
    await addContacts("الرقم\n01001234561");
    options.onSend = () => "drop";
    const id = await launch();
    await runCampaigns(soon());
    await runCampaigns(new Date(Date.now() + 600_000));
    expect(mock.state.sent).toHaveLength(1);
    expect((await recipientsOf(id))[0]!.status).toBe("failed");
    await event({ statuses: [{ id: "wamid.lost", status: "delivered", biz_opaque_callback_data: mock.state.sent[0]!.biz_opaque_callback_data }] });
    expect((await recipientsOf(id))[0]).toMatchObject({ status: "delivered", error: null });
  });

  it("does not resend rows left behind by a crash", async () => {
    await addContacts("الرقم\n01001234561");
    const id = await launch();
    await db.update(recipients).set({ status: "sending", claimedAt: new Date(Date.now() - 600_000) });
    await releaseStuck();
    await runCampaigns(soon());
    expect(mock.state.sent).toHaveLength(0);
    expect((await recipientsOf(id))[0]!.status).toBe("failed");
  });

  it("stops at the daily limit and continues a day later", async () => {
    await addContacts("الرقم\n01001234561\n01001234562\n01001234563");
    await db.update(channels).set({ dailyLimit: 2 });
    const id = await launch();
    await runCampaigns(soon());
    await runCampaigns(soon());
    expect(mock.state.sent).toHaveLength(2);
    expect((await campaignOf(id)).waitReason).toBe(WAIT_LIMIT);
    await runCampaigns(new Date(Date.now() + 25 * 3_600_000));
    expect(mock.state.sent).toHaveLength(3);
  });

  it("waits for sending hours", async () => {
    await addContacts("الرقم\n01001234561");
    await db.update(workspaces).set({ sendFromHour: 10, sendToHour: 21, timezone: "Africa/Cairo" });
    const id = await launch();
    await runCampaigns(new Date(new Date().setUTCHours(1, 0, 0, 0) + 86_400_000));
    expect(mock.state.sent).toHaveLength(0);
    expect((await campaignOf(id)).waitReason).toContain("10:00");
  });

  it("skips someone who opted out after the campaign started", async () => {
    await addContacts("الرقم\n01001234561");
    const id = await launch();
    await db.update(contacts).set({ consent: "opted_out" });
    await runCampaigns(soon());
    expect(mock.state.sent).toHaveLength(0);
    expect((await recipientsOf(id))[0]!.status).toBe("skipped");
  });
});

describe("incoming events", () => {
  it("tracks delivery in any order, counts the reply, and retargets readers", async () => {
    await addContacts("الرقم\n01001234561\n01001234562");
    const id = await launch();
    await runCampaigns(soon());
    for (const sent of mock.state.sent)
      for (const status of ["read", "delivered", "sent"])
        await event({ statuses: [{ id: `wamid.${sent.to}`, status, biz_opaque_callback_data: sent.biz_opaque_callback_data }] });
    await inbound("201001234562", "بكام؟");
    const rows = await recipientsOf(id);
    expect(rows.map((row) => row.status)).toEqual(["read", "read"]);
    expect(rows.filter((row) => row.repliedAt)).toHaveLength(1);
    expect(await countAudience(workspaceId, { type: "campaign", campaignId: id, outcome: "read_no_reply", excludeTagIds: [] }, "MARKETING")).toEqual({ total: 1, allowed: 1 });
  });

  it("pauses the campaign when a block arrives later", async () => {
    await addContacts("الرقم\n01001234561");
    const id = await launch();
    await runCampaigns(soon());
    await event({ statuses: [{ id: "w", status: "failed", errors: [{ code: 131042 }], biz_opaque_callback_data: mock.state.sent[0]!.biz_opaque_callback_data }] });
    expect((await campaignOf(id)).status).toBe("paused");
  });

  it("stores a repeated message once and answers it once", async () => {
    await db.insert(autoRules).values({ workspaceId, trigger: "first_message", reply: "أهلًا بيك" });
    await inbound("201001234561", "سلام", "same-id");
    await inbound("201001234561", "سلام", "same-id");
    const [conversation] = await db.select().from(conversations);
    expect(conversation!.unread).toBe(1);
    expect(mock.state.sent.map((message) => message.text?.body)).toEqual(["أهلًا بيك"]);
  });

  it("opts people out by word, and a file or a sheet cannot bring them back", async () => {
    await addContacts("الرقم\n01001234561");
    await inbound("201001234561", "إيقاف");
    await addContacts("الرقم\n01001234561");
    expect((await contactBy("201001234561")).consent).toBe("opted_out");
    expect(mock.state.sent).toHaveLength(1);
  });

  it("keeps a customer who hides their number", async () => {
    await event({ contacts: [{ user_id: "EG.1", profile: { name: "ليلى", username: "laila" } }], messages: [{ id: "m1", from_user_id: "EG.1", type: "text", text: { body: "مرحبا" } }] });
    const [conversation] = await db.select().from(conversations);
    expect(await sendReply(workspaceId, conversation!.id, "أهلًا", null)).toBeNull();
    expect(mock.state.sent[0]).toMatchObject({ recipient: "EG.1" });
    // ولما الرقم يظهر بعدها، نفس العميل يتكمل
    await event({ contacts: [{ wa_id: "201001234561", user_id: "EG.1" }], messages: [{ id: "m2", from: "201001234561", from_user_id: "EG.1", type: "text", text: { body: "تاني" } }] });
    expect(await db.select().from(contacts)).toHaveLength(1);
    expect((await contactBy("201001234561")).name).toBe("ليلى");
  });

  it("blocks free replies after 24 hours", async () => {
    await inbound("201001234561", "سلام");
    await db.update(conversations).set({ lastInboundAt: new Date(Date.now() - 25 * 3_600_000) });
    const [conversation] = await db.select().from(conversations);
    expect(await sendReply(workspaceId, conversation!.id, "أهلًا", null)).toContain("24 ساعة");
    expect(mock.state.sent).toHaveLength(0);
  });

  it("ignores events for another account", async () => {
    await db.insert(webhookEvents).values({ channelId: channel.id, payload: { entry: [{ id: "999", changes: [{ field: "messages", value: { metadata: { phone_number_id: DEMO.phoneNumberId }, messages: [{ id: "x", from: "201001234561", type: "text", text: { body: "hi" } }] } }] }] } });
    await processWebhooks(soon());
    expect(await db.select().from(contacts)).toHaveLength(0);
  });
});

describe("contact sync", () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  const base: SyncMapping = { phone: "", name: "", company: "", tags: [], consent: "none", consentColumn: "", consentSource: "form", twoWay: false };
  async function addSync(kind: "google_sheet" | "monday", columns: string[], mapping: Partial<SyncMapping>) {
    await db.insert(syncs).values({
      workspaceId, kind, name: "s", remoteId: "1", tab: "العملاء", active: true,
      columns: columns.map((id) => ({ id, title: id, type: "text" })),
      mapping: { ...base, ...mapping },
      secretEnc: encrypt(kind === "monday" ? "key" : JSON.stringify({ type: "service_account", client_email: "a@b.iam.gserviceaccount.com", private_key: key })),
    });
  }
  const rerun = async () => {
    await db.update(syncs).set({ nextRunAt: new Date(0) });
    await runDueSyncs();
    return (await db.select().from(syncs))[0]!;
  };

  it("follows a Google Sheet: tags change with the sheet, consent follows its column", async () => {
    await addSync("google_sheet", ["الاسم", "رقم الموبايل", "الحالة", "المدينة", "موافق"], { phone: "رقم الموبايل", name: "الاسم", tags: ["الحالة"], consent: "column", consentColumn: "موافق" });
    expect((await rerun()).lastError).toBeNull();
    expect(await contactBy("201112345672")).toMatchObject({ name: "كريم سمير", consent: "subscribed", attrs: { المدينة: "طنطا" } });
    expect((await contactBy("201223456783")).consent).toBe("unknown");
    expect(await tagsOf("201112345672")).toEqual(["مهتم"]);
    const kareem = await contactBy("201112345672");
    await db.execute(sql`with t as (insert into tags (workspace_id, name) values (${workspaceId}, 'يدوي') returning id) insert into contact_tags select ${kareem.id}::uuid, id from t`);
    mock.state.sheet[2]![2] = "عميل جملة";
    await rerun();
    expect(await tagsOf("201112345672")).toEqual(["عميل جملة", "يدوي"]);
  });

  it("stops with a clear reason when a mapped column disappears", async () => {
    await addSync("google_sheet", ["عمود قديم"], { phone: "عمود قديم" });
    expect((await rerun()).lastError).toContain("عمود قديم");
  });

  it("syncs monday both ways without duplicates", async () => {
    await addSync("monday", ["name", "phone_1", "status_1", "text_city"], { phone: "phone_1", name: "name", tags: ["status_1"], consent: "all", twoWay: true });
    await addContacts("الرقم,الاسم\n01001234561,منى");
    const before = mock.state.board.items.length;
    expect((await rerun()).lastError).toBeNull();
    expect(await contactBy("966501234567")).toMatchObject({ name: "هدى علي", consent: "subscribed", attrs: { text_city: "جدة" } });
    expect(await tagsOf("201009991111")).toEqual(["Lead"]);
    expect(mock.state.board.items).toHaveLength(before + 1);
    // اللي يتمسح من البورد ما يرجعش يتضاف
    mock.state.board.items.pop();
    await rerun();
    expect(mock.state.board.items).toHaveLength(before);
  });
});
