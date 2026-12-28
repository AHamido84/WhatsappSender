import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, hashPassword, validSignature, verifyPassword } from "@/lib/crypto";
import { consentIntent, matchesKeyword } from "@/lib/opt-out";
import { normalizePhone } from "@/lib/phone";
import { buildSendComponents, inspectTemplate, renderTemplate, resolveValue, variableProblems } from "@/lib/template";
import { zonedTime } from "@/lib/time";
import type { VariableMap } from "@/lib/types";
import { insideHours } from "@/server/campaigns";
import { decodeCsv, parseContacts } from "@/server/import-contacts";
import { advise, parseLimit } from "@/server/meta";
import { DEMO_TEMPLATES } from "../scripts/mock-server";

describe("phone numbers", () => {
  it.each([
    ["01001234567", "201001234567"],
    ["1001234567", "201001234567"],
    ["+20 100 123 4567", "201001234567"],
    ["00201001234567", "201001234567"],
    ["201001234567", "201001234567"],
    ["٠١٠٠١٢٣٤٥٦٧", "201001234567"],
    ["966501234567", "966501234567"],
  ])("reads %s", (input, expected) => expect(normalizePhone(input, "EG")).toBe(expected));
  it.each(["", "123", "abc", "0100123"])("rejects %s", (input) => expect(normalizePhone(input, "EG")).toBeNull());
});

describe("templates", () => {
  const { components, category } = DEMO_TEMPLATES[0]!;
  const contact = { name: "منى", phone: "201001234567", company: "", attrs: { المدينة: "طنطا" } };
  const variables: VariableMap = {
    "body:1": { source: "name", value: "", fallback: "عميلنا" },
    "body:2": { source: "text", value: "20%\n فورًا", fallback: "" },
    "body:3": { source: "attr", value: "المدينة", fallback: "مصر" },
    "button:1": { source: "text", value: "winter", fallback: "" },
  };
  it("lists every value a person must fill", () => {
    const { fields, unsupported } = inspectTemplate(category, components);
    expect(unsupported).toBeNull();
    expect(fields.map((field) => [field.key, field.example])).toEqual([["body:1", "منى"], ["body:2", "20%"], ["body:3", "القاهرة"], ["button:1", "winter"]]);
    expect(variableProblems(fields, variables)).toEqual([]);
    expect(variableProblems(fields, {})).toHaveLength(4);
  });
  it("builds the request Meta expects", () => {
    expect(buildSendComponents(components, variables, contact)).toEqual([
      { type: "body", parameters: [{ type: "text", text: "منى" }, { type: "text", text: "20% فورًا" }, { type: "text", text: "طنطا" }] },
      { type: "button", sub_type: "url", index: "1", parameters: [{ type: "text", text: "winter" }] },
    ]);
  });
  it("sends named parameters by name", () => {
    expect(buildSendComponents(DEMO_TEMPLATES[1]!.components, { "body:customer_name": { source: "name", value: "", fallback: "x" } }, contact)).toEqual([
      { type: "body", parameters: [{ type: "text", parameter_name: "customer_name", text: "منى" }] },
    ]);
  });
  it("uses the fallback when contact data is missing", () => {
    const text = renderTemplate(components, (key) => resolveValue(variables[key], { ...contact, name: " ", attrs: {} })).body;
    expect(text).toContain("أهلًا عميلنا");
    expect(text).toContain("جوه مصر");
  });
  it("refuses what it cannot send", () => {
    expect(inspectTemplate("AUTHENTICATION", []).unsupported).toBeTruthy();
    expect(inspectTemplate("MARKETING", [{ type: "CAROUSEL" }]).unsupported).toBeTruthy();
  });
});

describe("opt-out words", () => {
  it.each(["إيقاف", "ايقاف", " STOP. ", "إلغاء الاشتراك"])("%s stops", (text) => expect(consentIntent(text)).toBe("stop"));
  it.each(["عايز ألغي الطلب", "stop by tomorrow", "شكرا"])("%s does not", (text) => expect(consentIntent(text)).toBeNull());
  it("matches whole keywords only", () => {
    expect(matchesKeyword("السعر كام؟", ["السعر"])).toBe(true);
    expect(matchesKeyword("الأسعار", ["سعر"])).toBe(false);
  });
});

describe("contact files", () => {
  it("reads Arabic headers, semicolons, tags and extra columns", () => {
    const result = parseContacts("الاسم;الرقم;الوسوم;المدينة\nمنى;01001234567;جملة|قديم;طنطا\nمنى عادل;+201001234567;;\nغلط;12;;", "EG");
    expect(result.contacts).toEqual([{ phone: "201001234567", name: "منى عادل", company: "", tags: [], attrs: {} }]);
    expect(result).toMatchObject({ invalid: [4], duplicates: 1 });
  });
  it("reads old Arabic Excel encoding", () => {
    expect(decodeCsv(Uint8Array.from([0xc7, 0xe1, 0xd1, 0xde, 0xe3]))).toBe("الرقم");
  });
  it("asks for a phone column", () => expect(() => parseContacts("a,b\n1,2", "EG")).toThrow());
});

describe("security", () => {
  it("encrypts secrets and detects tampering", () => {
    const sealed = encrypt("token");
    expect(sealed).not.toContain("token");
    expect(decrypt(sealed)).toBe("token");
    const raw = Buffer.from(sealed, "base64");
    raw[raw.length - 1]! ^= 1;
    expect(() => decrypt(raw.toString("base64"))).toThrow();
  });
  it("checks passwords", async () => {
    const stored = await hashPassword("correct horse");
    expect(await verifyPassword("correct horse", stored)).toBe(true);
    expect(await verifyPassword("wrong", stored)).toBe(false);
  });
  it("checks Meta signatures", () => {
    const signature = `sha256=${createHmac("sha256", "s").update("{}").digest("hex")}`;
    expect(validSignature("{}", signature, "s")).toBe(true);
    expect(validSignature("{ }", signature, "s")).toBe(false);
    expect(validSignature("{}", null, "s")).toBe(false);
  });
});

describe("sending rules", () => {
  it("reads Meta limits", () => {
    expect([parseLimit("TIER_250"), parseLimit("TIER_2K"), parseLimit("TIER_100K"), parseLimit("TIER_UNLIMITED"), parseLimit(undefined)]).toEqual([250, 2000, 100000, null, 250]);
  });
  it("handles sending hours across midnight", () => {
    expect([insideHours(9, 10, 21), insideHours(10, 10, 21), insideHours(21, 10, 21), insideHours(1, 20, 2), insideHours(5, 0, 0)]).toEqual([false, true, false, true, true]);
  });
  it("knows what stops a campaign", () => {
    expect([advise(131042).action, advise(130429).action, advise(131049).action]).toEqual(["pause", "retry", "fail"]);
  });
  it("converts company time across daylight saving", () => {
    expect(zonedTime("2026-12-28T18:30", "Africa/Cairo").toISOString()).toBe("2026-12-28T16:30:00.000Z");
    expect(zonedTime("2026-07-01T18:30", "Africa/Cairo").toISOString()).toBe("2026-07-01T15:30:00.000Z");
  });
});
