import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { Link } from "@/components/link";
import { z } from "zod";
import { Empty, PageHead } from "@/components/page-head";
import { ConsentBadge } from "@/components/status";
import { db } from "@/db";
import { contacts, contactTags, tags } from "@/db/schema";
import { requireSession } from "@/server/auth";

export const metadata = { title: "جهات الاتصال" };

const PAGE = 50;
const search = z.object({
  q: z.string().trim().max(100).catch(""),
  tag: z.uuid().optional().catch(undefined),
  consent: z.enum(["subscribed", "unknown", "opted_out"]).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
});

export default async function ContactsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { workspace, role } = await requireSession();
  const { q, tag, consent, page } = search.parse(await searchParams);
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const digits = q.replace(/\D/g, "").replace(/^0+/, "");
  const where = and(
    eq(contacts.workspaceId, workspace.id),
    q ? or(ilike(contacts.name, like), ilike(contacts.company, like), digits.length > 2 ? ilike(contacts.phone, `%${digits}%`) : undefined) : undefined,
    consent ? eq(contacts.consent, consent) : undefined,
    tag ? sql`exists (select 1 from contact_tags ct where ct.contact_id = ${contacts.id} and ct.tag_id = ${tag})` : undefined,
  );
  const [rows, [found], tagList] = await Promise.all([
    db.select().from(contacts).where(where).orderBy(desc(contacts.createdAt), asc(contacts.id)).limit(PAGE).offset((page - 1) * PAGE),
    db.select({ total: sql<number>`count(*)::int` }).from(contacts).where(where),
    db.select().from(tags).where(eq(tags.workspaceId, workspace.id)).orderBy(asc(tags.name)),
  ]);
  const links = rows.length
    ? await db
        .select({ contactId: contactTags.contactId, name: tags.name })
        .from(contactTags)
        .innerJoin(tags, eq(tags.id, contactTags.tagId))
        .where(inArray(contactTags.contactId, rows.map((row) => row.id)))
    : [];
  const tagsOf = Map.groupBy(links, (link) => link.contactId);
  const pages = Math.max(1, Math.ceil(found!.total / PAGE));
  const pageLink = (target: number) =>
    `/contacts?${new URLSearchParams({ ...(q && { q }), ...(tag && { tag }), ...(consent && { consent }), page: String(target) })}`;
  const filtered = Boolean(q || tag || consent);

  return (
    <>
      <PageHead title="جهات الاتصال" note={`${found!.total.toLocaleString("en")} ${filtered ? "نتيجة" : "عميل"}`}>
        {role !== "agent" && (
          <>
            <Link href="/automation" className="btn btn-quiet">مزامنة تلقائية</Link>
            <Link href="/contacts/import" className="btn btn-quiet">استيراد ملف</Link>
          </>
        )}
        <Link href="/contacts/new" className="btn btn-main">إضافة عميل</Link>
      </PageHead>
      <form className="mb-4 grid gap-2 sm:grid-cols-[1fr_12rem_12rem_auto]">
        <input className="field" name="q" defaultValue={q} placeholder="ابحث بالاسم أو الرقم أو الشركة" aria-label="بحث" />
        <select className="field" name="tag" defaultValue={tag ?? ""} aria-label="الوسم">
          <option value="">كل الوسوم</option>
          {tagList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select className="field" name="consent" defaultValue={consent ?? ""} aria-label="الموافقة">
          <option value="">كل حالات الموافقة</option>
          <option value="subscribed">موافق</option>
          <option value="unknown">غير معروف</option>
          <option value="opted_out">وقف الرسايل</option>
        </select>
        <button className="btn btn-quiet">بحث</button>
      </form>
      {rows.length === 0 ? (
        <Empty title={filtered ? "مفيش نتايج" : "مفيش عملاء لسه"}>
          {filtered ? <Link href="/contacts" className="link">امسح البحث</Link> : "استورد ملف CSV، أو اربط Google Sheets أو monday من صفحة الأتمتة."}
        </Empty>
      ) : (
        <div className="panel overflow-x-auto p-0">
          <table className="grid-table">
            <thead><tr><th>الاسم</th><th>الرقم</th><th>الشركة</th><th>الوسوم</th><th>الموافقة</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td><Link href={`/contacts/${row.id}`} className="link">{row.name || "من غير اسم"}</Link></td>
                  <td className="whitespace-nowrap"><bdi dir="ltr">{row.phone ? `+${row.phone}` : `@${row.username ?? "رقم مخفي"}`}</bdi></td>
                  <td>{row.company}</td>
                  <td><span className="flex flex-wrap gap-1">{tagsOf.get(row.id)?.map((item) => <span key={item.name} className="chip">{item.name}</span>)}</span></td>
                  <td><ConsentBadge consent={row.consent} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-center gap-3 text-sm" aria-label="الصفحات">
          {page > 1 && <Link className="btn btn-quiet" href={pageLink(page - 1)}>السابق</Link>}
          <span>صفحة {page} من {pages}</span>
          {page < pages && <Link className="btn btn-quiet" href={pageLink(page + 1)}>التالي</Link>}
        </nav>
      )}
    </>
  );
}
