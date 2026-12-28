import type { SourceColumn, SyncMapping } from "./types";

const HINTS = {
  phone: /phone|mobile|whats|رقم|موبايل|هاتف|جوال|واتس|تليفون/i,
  name: /name|اسم|عميل/i,
  company: /company|account|شرك/i,
  tags: /tag|status|stage|segment|label|وسم|وسوم|حاله|حالة|مرحلة|تصنيف|نوع/i,
  consent: /consent|opt|موافق/i,
};

/** اقتراح أولي للأعمدة، والمستخدم بيراجعه قبل الحفظ */
export function guessMapping(columns: SourceColumn[]): SyncMapping {
  const find = (pattern: RegExp, taken: string[] = []) =>
    columns.find((column) => pattern.test(column.title) && !taken.includes(column.id))?.id ?? "";
  const phone = columns.find((column) => column.type === "phone")?.id ?? find(HINTS.phone);
  const name = columns.find((column) => column.type === "name")?.id ?? find(HINTS.name, [phone]);
  const company = find(HINTS.company, [phone, name]);
  const consentColumn = find(HINTS.consent, [phone, name, company]);
  const used = [phone, name, company, consentColumn];
  return {
    phone,
    name,
    company,
    tags: columns.filter((column) => HINTS.tags.test(column.title) && !used.includes(column.id)).map((column) => column.id).slice(0, 5),
    consent: consentColumn ? "column" : "none",
    consentColumn,
    consentSource: "",
    twoWay: false,
  };
}
