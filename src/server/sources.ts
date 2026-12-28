import { createSign } from "node:crypto";
import { z } from "zod";
import { formatPhone } from "@/lib/phone";
import type { SourceColumn, SyncMapping } from "@/lib/types";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export class SourceError extends Error {}

export type SourceRow = Record<string, string>;
export type NewRow = { phone: string; name: string; company: string; tags: string[] };

export interface ContactSource {
  describe(): Promise<{ title: string; tab: string; columns: SourceColumn[] }>;
  rows(): Promise<SourceRow[]>;
  append(rows: NewRow[], mapping: SyncMapping, saved: (row: NewRow) => Promise<void>): Promise<void>;
}

export const MAX_ROWS = 50_000;

async function call(url: string, init: RequestInit, service: string) {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new SourceError(`تعذر الاتصال بـ ${service}`);
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, ok: response.ok, data };
}

// ---- Google Sheets ----

const serviceAccount = z.object({
  type: z.literal("service_account"),
  client_email: z.email(),
  private_key: z.string().includes("PRIVATE KEY"),
});

export function readServiceAccount(json: string) {
  try {
    return serviceAccount.parse(JSON.parse(json));
  } catch {
    throw new SourceError("ده مش ملف حساب خدمة من جوجل. لازم يكون ملف JSON اللي اتحمل من Google Cloud");
  }
}

export function sheetIdFrom(input: string) {
  const id = /\/spreadsheets\/d\/([\w-]+)/.exec(input)?.[1] ?? input.trim();
  if (!/^[\w-]{20,}$/.test(id)) throw new SourceError("رابط الشيت مش صحيح");
  return id;
}

async function googleToken(json: string) {
  const account = readServiceAccount(json);
  const tokenUrl = process.env.GOOGLE_TOKEN_URL ?? "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key, "base64url");
  } catch {
    throw new SourceError("المفتاح اللي جوه ملف جوجل تالف. حمّل ملف جديد");
  }
  const { ok, data } = await call(
    tokenUrl,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${unsigned}.${signature}`,
      }),
    },
    "جوجل",
  );
  if (!ok || typeof data.access_token !== "string") throw new SourceError("جوجل رفضت مفتاح حساب الخدمة");
  return { token: data.access_token, email: account.client_email };
}

export function googleSheet(secret: string, spreadsheetId: string, tab: string): ContactSource {
  const base = `${process.env.GOOGLE_SHEETS_URL ?? "https://sheets.googleapis.com"}/v4/spreadsheets/${spreadsheetId}`;
  let auth: ReturnType<typeof googleToken> | undefined;
  const request = async (path: string, init: RequestInit = {}) => {
    const { token, email } = await (auth ??= googleToken(secret));
    const { status, ok, data } = await call(
      `${base}${path}`,
      { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } },
      "جوجل شيت",
    );
    if (status === 403) throw new SourceError(`افتح الشيت واعمل مشاركة مع ${email} بصلاحية محرر`);
    if (status === 404) throw new SourceError("الشيت مش موجود");
    if (status === 400 && path.startsWith("/values")) throw new SourceError(`الورقة «${tab}» مش موجودة في الشيت`);
    if (!ok) throw new SourceError(`جوجل شيت رجع خطأ ${status}`);
    return data;
  };
  const range = (name: string) => encodeURIComponent(`'${name.replace(/'/g, "''")}'`);
  const table = async (name: string) => {
    const data = await request(
      `/values/${range(name)}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
    );
    const [header = [], ...rows] = (data.values ?? []) as unknown[][];
    return { header: header.map((cell) => String(cell).trim()), rows };
  };

  return {
    async describe() {
      const data = (await request("?fields=properties.title,sheets.properties.title")) as {
        properties: { title: string };
        sheets: { properties: { title: string } }[];
      };
      const name = tab || data.sheets[0]!.properties.title;
      const { header } = await table(name);
      const titles = [...new Set(header.filter(Boolean))];
      if (!titles.length) throw new SourceError("أول صف في الشيت لازم يكون أسماء الأعمدة");
      return { title: data.properties.title, tab: name, columns: titles.map((title) => ({ id: title, title, type: "text" })) };
    },
    async rows() {
      const { header, rows } = await table(tab);
      if (rows.length > MAX_ROWS) throw new SourceError(`الشيت أكبر من ${MAX_ROWS} صف`);
      return rows.map((row) => {
        const cells: SourceRow = {};
        header.forEach((title, index) => {
          if (title && !(title in cells)) cells[title] = String(row[index] ?? "").trim();
        });
        return cells;
      });
    },
    async append(rows, mapping, saved) {
      const { header } = await table(tab);
      const width = header.length;
      const values = rows.map((row) => {
        const line = Array<string>(width).fill("");
        const put = (column: string, value: string) => {
          const index = header.indexOf(column);
          if (column && index >= 0) line[index] = value;
        };
        put(mapping.name, row.name);
        put(mapping.company, row.company);
        put(mapping.phone, `+${row.phone}`);
        if (mapping.tags[0]) put(mapping.tags[0], row.tags.join("، "));
        return line;
      });
      // RAW علشان اسم عميل يبدأ بـ = ما يتنفذش كمعادلة
      await request(`/values/${range(tab)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: "POST",
        body: JSON.stringify({ majorDimension: "ROWS", values }),
      });
      for (const row of rows) await saved(row);
    },
  };
}

// ---- monday ----

const NAME_COLUMN = "name";
const SKIP_TYPES = new Set(["name", "subtasks", "button", "file", "mirror", "board_relation", "formula", "auto_number"]);
const TEXT_TYPES = new Set(["text", "long_text"]);

export function boardIdFrom(input: string) {
  const id = /\/boards\/(\d+)/.exec(input)?.[1] ?? input.trim();
  if (!/^\d+$/.test(id)) throw new SourceError("رابط البورد مش صحيح");
  return id;
}

type Item = { name: string; column_values: { id: string; text: string | null; phone?: string | null }[] };
type Page = { cursor: string | null; items: Item[] };

export function mondayBoard(token: string, boardId: string): ContactSource {
  const query = async <T>(text: string, variables: Record<string, unknown>): Promise<T> => {
    const { status, ok, data } = await call(
      process.env.MONDAY_API_URL ?? "https://api.monday.com/v2",
      {
        method: "POST",
        headers: { authorization: token, "content-type": "application/json", "API-Version": "2026-10" },
        body: JSON.stringify({ query: text, variables }),
      },
      "monday",
    );
    if (status === 401) throw new SourceError("مفتاح monday غلط أو انتهى");
    const errors = data.errors as { message?: string }[] | undefined;
    if (!ok || errors?.length) throw new SourceError(`monday رجع خطأ: ${errors?.[0]?.message ?? status}`);
    return data.data as T;
  };
  const board = async () => {
    const data = await query<{ boards: { name: string; columns: SourceColumn[] }[] }>(
      "query ($id: [ID!]) { boards(ids: $id) { name columns { id title type } } }",
      { id: [boardId] },
    );
    if (!data.boards[0]) throw new SourceError("البورد مش موجود، أو المفتاح مالوش صلاحية عليه");
    return data.boards[0];
  };
  const ITEMS = "cursor items { name column_values { id text ... on PhoneValue { phone } } }";

  return {
    async describe() {
      const { name, columns } = await board();
      return {
        title: name,
        tab: "",
        columns: [
          { id: NAME_COLUMN, title: "اسم العنصر", type: "name" },
          ...columns.filter((column) => !SKIP_TYPES.has(column.type)),
        ],
      };
    },
    async rows() {
      const rows: SourceRow[] = [];
      const first = await query<{ boards: { items_page: Page }[] }>(
        `query ($id: [ID!]) { boards(ids: $id) { items_page(limit: 500) { ${ITEMS} } } }`,
        { id: [boardId] },
      );
      let page = first.boards[0]?.items_page;
      if (!page) throw new SourceError("البورد مش موجود، أو المفتاح مالوش صلاحية عليه");
      for (;;) {
        for (const item of page.items) {
          const cells: SourceRow = { [NAME_COLUMN]: item.name.trim() };
          for (const value of item.column_values) cells[value.id] = (value.phone ?? value.text ?? "").trim();
          rows.push(cells);
        }
        if (!page.cursor) return rows;
        if (rows.length > MAX_ROWS) throw new SourceError(`البورد أكبر من ${MAX_ROWS} عنصر`);
        const next: { next_items_page: Page } = await query(
          `query ($cursor: String!) { next_items_page(limit: 500, cursor: $cursor) { ${ITEMS} } }`,
          { cursor: page.cursor },
        );
        page = next.next_items_page;
      }
    },
    async append(rows, mapping, saved) {
      const types = new Map((await board()).columns.map((column) => [column.id, column.type]));
      for (const row of rows) {
        const values: Record<string, unknown> = {};
        const parsed = parsePhoneNumberFromString(`+${row.phone}`);
        if (types.get(mapping.phone) === "phone")
          values[mapping.phone] = { phone: `+${row.phone}`, countryShortName: parsed?.country ?? "" };
        else if (TEXT_TYPES.has(types.get(mapping.phone) ?? "")) values[mapping.phone] = `+${row.phone}`;
        if (row.company && TEXT_TYPES.has(types.get(mapping.company) ?? "")) values[mapping.company] = row.company;
        await query(
          "mutation ($board: ID!, $name: String!, $values: JSON!) { create_item(board_id: $board, item_name: $name, column_values: $values) { id } }",
          { board: boardId, name: row.name || formatPhone(row.phone), values: JSON.stringify(values) },
        );
        // التسجيل بعد كل عنصر، علشان لو وقفنا في النص ما نكررش اللي اتضاف
        await saved(row);
      }
    },
  };
}
