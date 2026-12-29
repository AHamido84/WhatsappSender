import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { autoRules, channels, contacts, conversations, messages, webhookEvents, workspaces } from "@/db/schema";
import { importFromPhone } from "@/server/channels";
import { completeSignup } from "@/server/link-number";
import { saveMetaApp } from "@/server/meta-app";
import { processWebhooks } from "@/server/webhooks";
import { DEMO, DEMO_NUMBERS, startMock } from "../scripts/mock-server";
import { startSite } from "./site";

let mock: Awaited<ReturnType<typeof startMock>>;
let closeSite: () => Promise<unknown>;
beforeAll(async () => {
  closeSite = await startSite();
  mock = await startMock(0, { webhookDelay: null });
  process.env.META_GRAPH_URL = mock.url;
});
afterAll(async () => {
  await mock.close();
  await closeSite();
  await pool().end();
});

const number = DEMO_NUMBERS[0]!;
const own = "201000000000";
const customer = "201001234567";
let channelId: string;
const connect = async (importPhone = true) => {
  mock.state.codes.set("code", [number.wabaId]);
  return completeSignup((await db.select().from(workspaces))[0]!.id, { code: "code", importPhone });
};
beforeEach(async () => {
  await db.execute(sql`truncate workspaces, users, meta_app cascade`);
  mock.state.sent.length = 0;
  mock.state.phoneImports.length = 0;
  mock.state.onPhoneApp.add(number.id);
  mock.state.phoneStatus.set(number.id, "PENDING");
  await db.insert(workspaces).values({ name: "أ" });
  await saveMetaApp({ appId: DEMO.appId, appSecret: DEMO.appSecret, configId: DEMO.configId });
  await connect();
  channelId = (await linked()).id;
});
const linked = async () => (await db.select().from(channels))[0]!;
const ago = (days: number) => String(Math.floor(Date.now() / 1000 - days * 86_400));
async function event(field: string, value: object, id = number.wabaId) {
  const metadata = field === "account_update" ? {} : { metadata: { phone_number_id: number.id } };
  await db.insert(webhookEvents).values({ channelId, payload: { entry: [{ id, changes: [{ field, value: { ...metadata, ...value } }] }] } });
  await processWebhooks(new Date(Date.now() + 1000));
  expect((await db.select().from(webhookEvents)).map((row) => row.error).filter(Boolean)).toEqual([]);
}
const thread = () => db.select().from(messages).orderBy(asc(messages.createdAt));
const conversation = async () => (await db.select().from(conversations))[0]!;
const text = (id: string, from: string, body: string, days: number, extra = {}) => ({ id, from, timestamp: ago(days), type: "text", text: { body }, ...extra });

describe("a number that stays on the phone", () => {
  it("is never registered again, and its phone data is asked for once", async () => {
    expect(await linked()).toMatchObject({ onPhoneApp: true, needsRegister: false, phoneImports: ["smb_app_state_sync", "history"] });
    expect(mock.state.phoneImports).toEqual(["smb_app_state_sync", "history"]);
    expect(await importFromPhone(await linked())).toEqual({});
    expect(mock.state.phoneImports).toHaveLength(2);
  });
  it("leaves the phone data alone unless the manager asked for it, and says when Meta refuses", async () => {
    await db.execute(sql`truncate channels cascade`);
    mock.state.phoneImports.length = 0;
    await connect(false);
    expect(mock.state.phoneImports).toEqual([]);
    mock.state.phoneImports.push("history");
    expect((await importFromPhone(await linked())).error).toContain("once");
    expect((await linked()).phoneImports).toEqual(["smb_app_state_sync"]);
  });
  it("shows messages sent from the phone, and clears the unread mark", async () => {
    await event("messages", { messages: [text("in1", customer, "بكام؟", 0.01)] });
    expect((await conversation()).unread).toBe(1);
    const echo = { message_echoes: [text("out1", own, "بـ 200 جنيه", 0, { to: customer })] };
    await event("smb_message_echoes", echo);
    await event("smb_message_echoes", echo);
    expect((await thread()).map((row) => [row.kind, row.status, row.body])).toEqual([["in", "received", "بكام؟"], ["out", "sent", "بـ 200 جنيه"]]);
    expect(await conversation()).toMatchObject({ unread: 0, preview: "بـ 200 جنيه" });
    await event("messages", { statuses: [{ id: "out1", status: "read" }] });
    expect((await thread())[1]!.status).toBe("read");
    expect(mock.state.sent).toHaveLength(0);
  });
  it("adds phone contacts with a tag and no marketing consent, and keeps removed ones", async () => {
    const contact = { full_name: "منى", phone_number: `+${customer}`, user_id: "EG.1" };
    await event("smb_app_state_sync", { state_sync: [{ type: "contact", action: "add", contact }, { type: "contact", action: "add", contact: { user_id: "EG.2" } }] });
    await event("smb_app_state_sync", { state_sync: [{ type: "contact", action: "remove", contact: { phone_number: customer, user_id: "EG.1" } }] });
    const rows = await db.select().from(contacts);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.phone)).toMatchObject({ phone: customer, name: "منى", consent: "unknown" });
    expect((await db.execute(sql`select 1 from contact_tags ct join tags t on t.id = ct.tag_id where t.name = 'من الموبايل'`)).rows).toHaveLength(2);
  });
  it("loads old chats quietly and in order, whatever order they arrive in", async () => {
    await db.insert(autoRules).values({ workspaceId: (await linked()).workspaceId, trigger: "first_message", reply: "أهلًا" });
    await event("messages", { messages: [text("new", customer, "جديدة", 0)] });
    mock.state.sent.length = 0;
    const chunk = (list: object[]) => ({ history: [{ metadata: { phase: 1, chunk_order: 1, progress: 50 }, threads: [{ id: customer, context: { wa_id: customer }, messages: list }] }] });
    await event("history", chunk([text("b", own, "رد", 29, { history_context: { status: "read" } }), text("a", customer, "سؤال", 30), { broken: true }]));
    await event("history", chunk([{ id: "pic", from: customer, timestamp: ago(28), type: "media_placeholder" }]));
    await event("history", chunk([{ id: "pic", from: customer, timestamp: ago(28), type: "image", image: { id: "m1", mime_type: "image/jpeg", caption: "الصورة" } }]));
    const old = (await thread()).filter((row) => ["a", "b", "pic", "new"].includes(row.wamid!));
    expect(old.map((row) => [row.wamid, row.kind, row.status, row.body])).toEqual([["a", "in", "received", "سؤال"], ["b", "out", "read", "رد"], ["pic", "in", "received", "الصورة"], ["new", "in", "received", "جديدة"]]);
    expect(old[2]!.mediaId).toBe("m1");
    expect(await conversation()).toMatchObject({ unread: 1, open: true });
    expect((await conversation()).lastInboundAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(mock.state.sent).toHaveLength(0);
  });
  it("puts chats older than a week in the closed list, and accepts a refusal to share", async () => {
    await event("history", { history: [{ threads: [{ id: customer, messages: [text("a", customer, "قديم", 60)] }] }] });
    expect(await conversation()).toMatchObject({ open: false, unread: 0 });
    await event("history", { history: [{ errors: [{ code: 2593109, title: "declined" }] }] });
  });
  it("says so when the number is disconnected, then lets the phone data be asked for again", async () => {
    await event("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: "404" } }, "999");
    expect((await linked()).lastError ?? "").not.toContain("اتفصل");
    await db.update(channels).set({ webhookOk: true }).where(eq(channels.id, channelId));
    await event("account_update", { event: "PARTNER_REMOVED", waba_info: { waba_id: number.wabaId } }, "999");
    expect(await linked()).toMatchObject({ webhookOk: false, lastError: expect.stringContaining("اتفصل") });
    mock.state.phoneImports.length = 0;
    await connect();
    expect(mock.state.phoneImports).toHaveLength(2);
  });
});
