import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { db, pool } from "@/db";
import { channels, metaApp, templates, workspaces } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";
import { activateChannel } from "@/server/channels";
import { companyIssues } from "@/server/company-stats";
import { completeSignup, continueLink } from "@/server/link-number";
import { getMetaApp, saveMetaApp } from "@/server/meta-app";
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

const keys = { appId: DEMO.appId, appSecret: DEMO.appSecret, configId: DEMO.configId };
const [first, , third, fourth] = DEMO_NUMBERS as [typeof DEMO_NUMBERS[number], unknown, typeof DEMO_NUMBERS[number], typeof DEMO_NUMBERS[number]];
let company: string;
beforeEach(async () => {
  await db.execute(sql`truncate workspaces, users, meta_app cascade`);
  mock.state.codes.clear();
  mock.state.phoneStatus.clear();
  mock.state.pins.clear();
  mock.state.codes.set("code", [first.wabaId]);
  company = (await db.insert(workspaces).values({ name: "أ" }).returning())[0]!.id;
  await saveMetaApp(keys);
});
const linked = async () => (await db.select().from(channels))[0]!;
const texts = async () => (await companyIssues([company])).map((issue) => issue.text).join("\n");

describe("the agency's Meta app", () => {
  it("checks the keys with Meta before saving, and stores the secret encrypted", async () => {
    await expect(saveMetaApp({ ...keys, appSecret: "wrong" })).rejects.toThrow();
    const [row] = await db.select().from(metaApp);
    expect(row).toMatchObject({ appId: DEMO.appId, name: "تطبيق الوكالة" });
    expect(row!.appSecretEnc).not.toContain(DEMO.appSecret);
  });
  it("keeps the old secret when the field is left empty, but not for another app", async () => {
    await saveMetaApp({ ...keys, appSecret: "", configId: "12345678" });
    expect(await getMetaApp()).toMatchObject({ appSecret: DEMO.appSecret, configId: "12345678" });
    await expect(saveMetaApp({ ...keys, appId: "999999", appSecret: "" })).rejects.toThrow("App secret");
  });
  it("gives a changed secret to the numbers linked through the app only", async () => {
    await completeSignup(company, { code: "code", wabaId: first.wabaId, phoneNumberId: first.id });
    await db.insert(channels).values({ workspaceId: company, wabaId: "1", phoneNumberId: "1", displayPhone: "1", verifiedName: "manual", accessTokenEnc: encrypt("t"), appSecretEnc: encrypt("other app"), verifyToken: "v" });
    await db.update(metaApp).set({ appSecretEnc: encrypt("old") });
    await db.update(channels).set({ appSecretEnc: encrypt("old") }).where(eq(channels.phoneNumberId, first.id));
    await saveMetaApp(keys);
    const secrets = Object.fromEntries((await db.select().from(channels)).map((channel) => [channel.verifiedName, decrypt(channel.appSecretEnc)]));
    expect(secrets).toEqual({ [first.verified_name]: DEMO.appSecret, manual: "other app" });
  });
});

describe("signing in with Facebook", () => {
  it("links the chosen number with its templates, and remembers when access ends", async () => {
    expect(await completeSignup(company, { code: "code", wabaId: first.wabaId, phoneNumberId: first.id })).toEqual({ phone: first.display_phone_number });
    const channel = await linked();
    expect(channel).toMatchObject({ workspaceId: company, wabaId: first.wabaId, needsRegister: false, pinEnc: null });
    expect([decrypt(channel.accessTokenEnc), decrypt(channel.appSecretEnc)]).toEqual([DEMO.token, DEMO.appSecret]);
    expect(await db.select().from(templates)).toHaveLength(3);
    expect(Math.round((channel.tokenExpiresAt!.getTime() - Date.now()) / 86_400_000)).toBe(60);
    expect(await texts()).not.toContain("بينتهي");
    await db.update(channels).set({ tokenExpiresAt: new Date(Date.now() + 86_400_000) });
    expect(await texts()).toContain("بينتهي");
  });
  it("finds the account by itself when the browser did not report it", async () => {
    expect(await completeSignup(company, { code: "code" })).toEqual({ phone: first.display_phone_number });
  });
  it("asks which number when the account has several", async () => {
    mock.state.codes.set("many", [third.wabaId]);
    const result = await completeSignup(company, { code: "many" });
    if (!("phones" in result)) throw new Error("expected a choice");
    expect(result.phones.map((phone) => phone.id)).toEqual([third.id, fourth.id]);
    expect(result.sealed).not.toContain(DEMO.token);
    expect(await db.select().from(channels)).toHaveLength(0);
    await expect(continueLink(crypto.randomUUID(), { sealed: result.sealed, phoneNumberId: fourth.id })).rejects.toThrow("انتهى");
    await expect(continueLink(company, { sealed: "junk", phoneNumberId: fourth.id })).rejects.toThrow("انتهى");
    await expect(continueLink(company, { sealed: result.sealed, phoneNumberId: first.id })).rejects.toThrow("مفيش رقم");
    expect(await continueLink(company, { sealed: result.sealed, phoneNumberId: fourth.id })).toEqual({ phone: fourth.display_phone_number });
  });
  it("refuses a used code and a number that belongs to another company", async () => {
    await completeSignup(company, { code: "code" });
    await expect(completeSignup(company, { code: "code" })).rejects.toThrow("expired");
    const [other] = await db.insert(workspaces).values({ name: "ب" }).returning();
    mock.state.codes.set("again", [first.wabaId]);
    await expect(completeSignup(other!.id, { code: "again" })).rejects.toThrow("شركة تانية");
    expect((await linked()).workspaceId).toBe(company);
  });
  it("activates a new number and keeps its PIN", async () => {
    mock.state.phoneStatus.set(first.id, "PENDING");
    expect(await completeSignup(company, { code: "code" })).toEqual({ phone: first.display_phone_number });
    const channel = await linked();
    expect(channel.needsRegister).toBe(false);
    expect(decrypt(channel.pinEnc!)).toMatch(/^\d{6}$/);
    expect(mock.state.pins.get(first.id)).toBe(decrypt(channel.pinEnc!));
  });
  it("links a number that has an old PIN, then activates it once the PIN is typed", async () => {
    mock.state.phoneStatus.set(first.id, "PENDING");
    mock.state.pins.set(first.id, "123456");
    expect(await completeSignup(company, { code: "code" })).toMatchObject({ error: expect.stringContaining("رمز تحقق") });
    expect((await linked()).needsRegister).toBe(true);
    expect(await texts()).toContain("رمز تحقق");
    expect(await activateChannel(await linked(), "123456")).toEqual({});
    expect(await texts()).not.toContain("رمز تحقق");
    expect((await linked()).needsRegister).toBe(false);
  });
});
