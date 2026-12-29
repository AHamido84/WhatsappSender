import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { channels, templates, workspaces } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { webhookUrl } from "@/server/channels";
import { continueLink, linkWithToken } from "@/server/link-number";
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

const keys = { token: DEMO.token, appSecret: DEMO.appSecret };
const [first, , third, fourth] = DEMO_NUMBERS as [typeof DEMO_NUMBERS[number], unknown, typeof DEMO_NUMBERS[number], typeof DEMO_NUMBERS[number]];
const MAKE = "https://hook.eu2.make.com/abc";
const ALL = ["whatsapp_business_management", "whatsapp_business_messaging"];
let company: string;
beforeEach(async () => {
  await db.execute(sql`truncate workspaces cascade`);
  company = (await db.insert(workspaces).values({ name: "أ" }).returning())[0]!.id;
  const { state } = mock;
  state.shared = [first.wabaId];
  state.assigned = [];
  state.token = { expires_at: 0, scopes: ALL };
  state.appWebhook = null;
  state.refusedFields = [];
  state.callbacks.clear();
  state.phoneCallbacks.clear();
  state.onPhoneApp.clear();
  state.pins.clear();
});
const linked = async () => (await db.select().from(channels))[0]!;

describe("linking with a pasted token", () => {
  it("finds the number and templates, and turns receiving on, for a number that stays on the phone", async () => {
    mock.state.onPhoneApp.add(first.id);
    expect(await linkWithToken(company, keys)).toEqual({ phone: first.display_phone_number });
    const channel = await linked();
    expect(channel).toMatchObject({ wabaId: first.wabaId, phoneNumberId: first.id, onPhoneApp: true, needsRegister: false, webhookOk: true, tokenExpiresAt: null });
    expect([decrypt(channel.accessTokenEnc), decrypt(channel.appSecretEnc)]).toEqual([DEMO.token, DEMO.appSecret]);
    expect(await db.select().from(templates)).toHaveLength(3);
    expect(mock.state.pins.size).toBe(0);
    expect(mock.state.appWebhook).toMatchObject({ callback_url: webhookUrl(channel.id), fields: expect.arrayContaining(["messages", "smb_message_echoes"]) });
    expect(mock.state.callbacks.get(first.wabaId)).toBe(webhookUrl(channel.id));
  });
  it("uses the accounts assigned to the system user when the token lists none", async () => {
    mock.state.shared = [];
    await expect(linkWithToken(company, keys)).rejects.toThrow("Assign");
    mock.state.assigned = [first.wabaId];
    expect(await linkWithToken(company, keys)).toEqual({ phone: first.display_phone_number });
  });
  it("asks which number, and accepts typed ids", async () => {
    mock.state.shared = [third.wabaId];
    const next = await linkWithToken(company, keys);
    if (!("phones" in next)) throw new Error("expected a choice");
    expect(next.phones.map((phone) => phone.id)).toEqual([third.id, fourth.id]);
    expect(await continueLink(company, { sealed: next.sealed, phoneNumberId: fourth.id })).toEqual({ phone: fourth.display_phone_number });
    expect(await linkWithToken(company, { ...keys, wabaId: first.wabaId, phoneNumberId: first.id })).toEqual({ phone: first.display_phone_number });
  });
  it("explains a bad token, another app's secret and a missing permission", async () => {
    await expect(linkWithToken(company, { ...keys, token: "junk" })).rejects.toThrow("المفتاح غلط");
    await expect(linkWithToken(company, { ...keys, appSecret: "junk" })).rejects.toThrow(DEMO.appId);
    mock.state.token.scopes = ALL.slice(0, 1);
    await expect(linkWithToken(company, keys)).rejects.toThrow("whatsapp_business_messaging");
    expect(await db.select().from(channels)).toHaveLength(0);
  });
  it("remembers when a temporary token ends", async () => {
    mock.state.token.expires_at = 1_900_000_000;
    await linkWithToken(company, keys);
    expect((await linked()).tokenExpiresAt).toEqual(new Date(1_900_000_000_000));
  });
});

describe("a number another program already receives for", () => {
  it.each(["app", "account", "phone"])("does not move receiving without consent (%s level)", async (level) => {
    if (level === "app") mock.state.appWebhook = { callback_url: MAKE, fields: ["messages"] };
    if (level === "account") mock.state.callbacks.set(first.wabaId, MAKE);
    if (level === "phone") mock.state.phoneCallbacks.set(first.id, MAKE);
    const next = await linkWithToken(company, keys);
    expect(next).toMatchObject({ receiver: "hook.eu2.make.com" });
    expect(await db.select().from(channels)).toHaveLength(0);
    if (!("sealed" in next)) return;
    expect(await continueLink(company, { sealed: next.sealed, phoneNumberId: first.id, takeOver: true })).toEqual({ phone: first.display_phone_number });
    expect(mock.state.callbacks.get(first.wabaId)).toBe(webhookUrl((await linked()).id));
    expect(mock.state.phoneCallbacks.size).toBe(0);
    // رابط التطبيق نفسه بتاع باقي الحسابات، فما بنلمسوش
    if (level === "app") expect(mock.state.appWebhook!.callback_url).toBe(MAKE);
  });
  it("does not ask again when the number already points here", async () => {
    await linkWithToken(company, keys);
    expect(await linkWithToken(company, keys)).toEqual({ phone: first.display_phone_number });
  });
});

describe("the app's own subscription", () => {
  it("falls back to the basic fields when Meta refuses the phone-app ones", async () => {
    mock.state.refusedFields = ["history"];
    expect(await linkWithToken(company, keys)).toEqual({ phone: first.display_phone_number });
    expect(mock.state.appWebhook!.fields).not.toContain("history");
  });
  it("links but says receiving is off when the app does not listen to messages", async () => {
    mock.state.appWebhook = { callback_url: `${process.env.APP_URL}/api/webhooks/app`, fields: ["account_update"] };
    expect(await linkWithToken(company, keys)).toMatchObject({ error: expect.stringContaining("استقبال") });
    expect((await linked()).lastError).toContain("messages");
  });
});
