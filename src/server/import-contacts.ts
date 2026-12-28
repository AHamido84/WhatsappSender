import { sql } from "drizzle-orm";
import { parse } from "csv-parse/sync";
import { db } from "@/db";
import { contacts, contactTags, tags } from "@/db/schema";
import { normalizeText } from "@/lib/opt-out";
import { normalizePhone } from "@/lib/phone";

const MAX_ROWS = 50_000;
const CHUNK = 1_000;

const HEADERS: Record<string, "phone" | "name" | "company" | "tags"> = Object.fromEntries(
  (
    [
      ["phone", ["phone", "mobile", "phone number", "whatsapp", "رقم", "الرقم", "موبايل", "الموبايل", "الهاتف", "رقم الهاتف", "رقم الموبايل", "الجوال", "رقم الجوال", "واتساب"]],
      ["name", ["name", "full name", "الاسم", "اسم", "اسم العميل", "العميل"]],
      ["company", ["company", "الشركة", "شركة"]],
      ["tags", ["tags", "tag", "وسوم", "الوسوم", "وسم"]],
    ] as const
  ).flatMap(([field, names]) => names.map((name) => [normalizeText(name), field])),
);

/** ملفات Excel العربي القديمة بتتحفظ بترميز windows-1256 */
export function decodeCsv(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

export type ParsedContact = {
  phone: string;
  name: string;
  company: string;
  tags: string[];
  attrs: Record<string, string>;
  /** موافقة العميل ده تحديدًا، غير الموافقة العامة للملف */
  agreed?: boolean;
};

export function parseContacts(text: string, country: string) {
  const records: string[][] = parse(text, {
    bom: true,
    delimiter: [",", ";", "\t"],
    relax_column_count: true,
    relax_quotes: true,
    skip_empty_lines: true,
    trim: true,
  });
  const [header, ...rows] = records;
  if (!header) throw new Error("الملف فاضي");
  const columns = header.map((name) => HEADERS[normalizeText(name)] ?? null);
  if (!columns.includes("phone")) throw new Error("مفيش عمود للأرقام. سمّي العمود «الرقم» أو phone");
  if (rows.length > MAX_ROWS) throw new Error(`أقصى عدد في الملف الواحد ${MAX_ROWS.toLocaleString("en")} صف`);

  const byPhone = new Map<string, ParsedContact>();
  const invalid: number[] = [];
  rows.forEach((row, rowIndex) => {
    const item: ParsedContact = { phone: "", name: "", company: "", tags: [], attrs: {} };
    row.forEach((cell, index) => {
      const field = columns[index];
      if (field === "tags") item.tags = cell.split(/[|،,]/).map((tag) => tag.trim()).filter(Boolean);
      else if (field) item[field] = cell;
      else if (header[index] && cell) item.attrs[header[index]] = cell;
    });
    const phone = normalizePhone(item.phone, country);
    if (!phone) invalid.push(rowIndex + 2);
    else byPhone.set(phone, { ...item, phone });
  });
  return { contacts: [...byPhone.values()], invalid, duplicates: rows.length - invalid.length - byPhone.size };
}

export async function ensureTags(workspaceId: string, names: string[]) {
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  if (!unique.length) return new Map<string, string>();
  const rows = await db
    .insert(tags)
    .values(unique.map((name) => ({ workspaceId, name })))
    .onConflictDoUpdate({ target: [tags.workspaceId, tags.name], set: { name: sql`excluded.name` } })
    .returning();
  return new Map(rows.map((row) => [row.name, row.id]));
}

export async function saveContacts(
  workspaceId: string,
  list: ParsedContact[],
  options: { consentSource: string | null; extraTags: string[]; perContact?: boolean },
): Promise<Map<string, string>> {
  const saved = new Map<string, string>();
  const tagIds = await ensureTags(workspaceId, [...options.extraTags, ...list.flatMap((item) => item.tags)]);
  const consentFor = (item: ParsedContact) =>
    options.consentSource && (!options.perContact || item.agreed)
      ? { consent: "subscribed" as const, consentSource: options.consentSource, consentAt: new Date() }
      : { consent: "unknown" as const, consentSource: null, consentAt: null };
  await db.transaction(async (tx) => {
    for (let start = 0; start < list.length; start += CHUNK) {
      const chunk = list.slice(start, start + CHUNK);
      const rows = await tx
        .insert(contacts)
        .values(chunk.map((item) => ({
            workspaceId,
            phone: item.phone,
            name: item.name,
            company: item.company,
            attrs: item.attrs,
            ...consentFor(item),
          })),
        )
        .onConflictDoUpdate({
          target: [contacts.workspaceId, contacts.phone],
          set: {
            name: sql`coalesce(nullif(excluded.name, ''), ${contacts.name})`,
            company: sql`coalesce(nullif(excluded.company, ''), ${contacts.company})`,
            attrs: sql`${contacts.attrs} || excluded.attrs`,
            // اللي وقف الرسايل ما يرجعش باستيراد ملف
            consent: sql`case when ${contacts.consent} = 'unknown' then excluded.consent else ${contacts.consent} end`,
            consentSource: sql`case when ${contacts.consent} = 'unknown' then excluded.consent_source else ${contacts.consentSource} end`,
            consentAt: sql`case when ${contacts.consent} = 'unknown' then excluded.consent_at else ${contacts.consentAt} end`,
          },
        })
        .returning({ id: contacts.id, phone: contacts.phone });
      for (const row of rows) if (row.phone) saved.set(row.phone, row.id);
      const links = chunk.flatMap((item) =>
        [...new Set([...options.extraTags, ...item.tags])].flatMap((name) => {
          const tagId = tagIds.get(name.trim());
          const contactId = saved.get(item.phone);
          return tagId && contactId ? [{ contactId, tagId }] : [];
        }),
      );
      for (let index = 0; index < links.length; index += CHUNK)
        await tx.insert(contactTags).values(links.slice(index, index + CHUNK)).onConflictDoNothing();
    }
  });
  return saved;
}

