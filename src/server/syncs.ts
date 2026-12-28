import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { contacts, contactTags, syncLinks, syncs, tags, workspaces } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { normalizeText } from "@/lib/opt-out";
import { normalizePhone } from "@/lib/phone";
import type { SourceColumn, SyncMapping } from "@/lib/types";
import { ensureTags, saveContacts, type ParsedContact } from "./import-contacts";
import { googleSheet, mondayBoard, SourceError, type SourceRow } from "./sources";

type Sync = typeof syncs.$inferSelect;

const PUSH_LIMIT = 200;
const CHUNK = 1_000;
const YES = new Set(["yes", "y", "true", "1", "v", "ok", "نعم", "اه", "ايوه", "موافق", "تم", "صح"].map(normalizeText));

export const openSource = (sync: Pick<Sync, "kind" | "remoteId" | "tab">, secret: string) =>
  sync.kind === "monday" ? mondayBoard(secret, sync.remoteId) : googleSheet(secret, sync.remoteId, sync.tab);

const splitTags = (value: string) => value.split(/[،,|]/).map((tag) => tag.trim()).filter(Boolean);

export function mapRows(rows: SourceRow[], columns: SourceColumn[], mapping: SyncMapping, country: string) {
  const used = new Set([mapping.phone, mapping.name, mapping.company, ...mapping.tags]);
  if (mapping.consent === "column") used.add(mapping.consentColumn);
  const byPhone = new Map<string, ParsedContact>();
  let invalid = 0;
  for (const row of rows) {
    const phone = normalizePhone(row[mapping.phone] ?? "", country);
    if (!phone) {
      if (Object.values(row).some(Boolean)) invalid++;
      continue;
    }
    byPhone.set(phone, {
      phone,
      name: row[mapping.name] ?? "",
      company: row[mapping.company] ?? "",
      tags: [...new Set(mapping.tags.flatMap((column) => splitTags(row[column] ?? "")))],
      attrs: Object.fromEntries(
        columns.flatMap(({ id, title }) => (used.has(id) || !row[id] ? [] : [[title, row[id]]])),
      ),
      agreed: mapping.consent === "all" || (mapping.consent === "column" && YES.has(normalizeText(row[mapping.consentColumn] ?? ""))),
    });
  }
  return { contacts: [...byPhone.values()], invalid };
}

/** الوسوم اللي جت من المصدر بتتبدل بالقيم الجديدة، ووسوم البرنامج ما تتلمسش */
async function applyTags(sync: Sync, list: ParsedContact[], ids: Map<string, string>) {
  const tagIds = await ensureTags(sync.workspaceId, list.flatMap((item) => item.tags));
  const known = await db.select().from(tags).where(eq(tags.workspaceId, sync.workspaceId));
  const idByName = new Map([...known.map((tag) => [tag.name, tag.id] as const), ...tagIds]);
  const links = await db.select().from(syncLinks).where(eq(syncLinks.syncId, sync.id));
  const before = new Map(links.map((link) => [link.contactId, link.tags]));

  const removed = new Map<string, string[]>();
  const added: { contactId: string; tagId: string }[] = [];
  const next: { syncId: string; contactId: string; tags: string[] }[] = [];
  for (const item of list) {
    const contactId = ids.get(item.phone);
    if (!contactId) continue;
    for (const name of before.get(contactId) ?? []) {
      const tagId = idByName.get(name);
      if (tagId && !item.tags.includes(name)) removed.set(tagId, [...(removed.get(tagId) ?? []), contactId]);
    }
    for (const name of item.tags) added.push({ contactId, tagId: idByName.get(name)! });
    next.push({ syncId: sync.id, contactId, tags: item.tags });
  }
  await db.transaction(async (tx) => {
    for (const [tagId, contactIds] of removed)
      await tx.delete(contactTags).where(and(eq(contactTags.tagId, tagId), inArray(contactTags.contactId, contactIds)));
    for (let i = 0; i < added.length; i += CHUNK)
      await tx.insert(contactTags).values(added.slice(i, i + CHUNK)).onConflictDoNothing();
    for (let i = 0; i < next.length; i += CHUNK)
      await tx
        .insert(syncLinks)
        .values(next.slice(i, i + CHUNK))
        .onConflictDoUpdate({ target: [syncLinks.syncId, syncLinks.contactId], set: { tags: sql`excluded.tags` } });
  });
}

/** عملاء البرنامج اللي المصدر ما شافهمش قبل كده */
async function pushNew(sync: Sync, mapping: SyncMapping, source: ReturnType<typeof openSource>) {
  const rows = await db
    .select({
      id: contacts.id,
      phone: sql<string>`${contacts.phone}`,
      name: contacts.name,
      company: contacts.company,
      tags: sql<string[]>`coalesce((select array_agg(t.name order by t.name) from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = ${contacts.id}), '{}')`,
    })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, sync.workspaceId),
        sql`${contacts.phone} is not null`,
        sql`not exists (select 1 from sync_links l where l.sync_id = ${sync.id} and l.contact_id = ${contacts.id})`,
      ),
    )
    .orderBy(contacts.createdAt)
    .limit(PUSH_LIMIT);
  if (!rows.length) return 0;
  const ids = new Map(rows.map((row) => [row.phone, row.id]));
  await source.append(rows, mapping, async (row) => {
    await db.insert(syncLinks).values({ syncId: sync.id, contactId: ids.get(row.phone)! }).onConflictDoNothing();
  });
  return rows.length;
}

export async function runSync(sync: Sync) {
  if (!sync.mapping) return;
  const { mapping } = sync;
  try {
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, sync.workspaceId));
    const source = openSource(sync, decrypt(sync.secretEnc));
    const rows = await source.rows();
    // عمود اتغير اسمه أو اتمسح: نقف بدل ما نمسح وسوم العملاء كلهم
    const needed = [mapping.phone, mapping.name, mapping.company, ...mapping.tags, mapping.consent === "column" ? mapping.consentColumn : ""];
    const missing = rows[0] ? needed.find((column) => column && !(column in rows[0]!)) : undefined;
    if (missing) {
      const title = sync.columns.find((column) => column.id === missing)?.title ?? missing;
      throw new SourceError(`العمود «${title}» مش موجود في المصدر. حدد الأعمدة من جديد`);
    }
    const { contacts: list, invalid } = mapRows(rows, sync.columns, mapping, workspace!.defaultCountry);
    const ids = list.length
      ? await saveContacts(
          sync.workspaceId,
          // الوسوم بتتسجل في applyTags علشان نعرف نشيل القديم
          list.map((item) => ({ ...item, tags: [] })),
          { consentSource: mapping.consent === "none" ? null : mapping.consentSource || sync.name, extraTags: [], perContact: true },
        )
      : new Map<string, string>();
    await applyTags(sync, list, ids);
    const pushed = mapping.twoWay ? await pushNew(sync, mapping, source) : 0;
    const result = [`العملاء المحدثين: ${list.length}`];
    if (pushed) result.push(`اتضاف للمصدر: ${pushed}`);
    if (invalid) result.push(`صفوف من غير رقم صحيح: ${invalid}`);
    await db.update(syncs).set({ lastRunAt: new Date(), lastResult: result.join("، "), lastError: null }).where(eq(syncs.id, sync.id));
  } catch (error) {
    if (!(error instanceof SourceError)) console.error("sync failed", sync.id, error);
    await db
      .update(syncs)
      .set({ lastRunAt: new Date(), lastError: error instanceof SourceError ? error.message : "حصل خطأ غير متوقع أثناء المزامنة" })
      .where(eq(syncs.id, sync.id));
  }
}

/** مزامنة واحدة في كل مرة، علشان لو الوقت خلص الباقي يفضل مستني دوره */
export async function runDueSync(now = new Date()) {
  const next = db
    .select({ id: syncs.id })
    .from(syncs)
    .where(and(eq(syncs.active, true), lte(syncs.nextRunAt, now)))
    .orderBy(syncs.nextRunAt)
    .limit(1)
    .for("update", { skipLocked: true });
  const [sync] = await db
    .update(syncs)
    .set({ nextRunAt: sql`${now}::timestamptz + make_interval(mins => ${syncs.everyMinutes})` })
    .where(inArray(syncs.id, next))
    .returning();
  if (sync) await runSync(sync);
  return Boolean(sync);
}
