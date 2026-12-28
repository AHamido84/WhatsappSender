import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Empty, PageHead } from "@/components/page-head";
import { DeliveryTrack } from "@/components/status";
import { companiesOf, requireUser } from "@/server/auth";
import { companyIssues, companyStats, share, type CompanyStats, type Period } from "@/server/company-stats";

export const metadata = { title: "أداء الشركات" };

const PERIODS: Period[] = [7, 30, 90];
const COLUMNS = {
  reached: { label: "وصلت", value: (row: CompanyStats) => row.reached },
  opened: { label: "قروا", value: (row: CompanyStats) => share(row.opened, row.reached) },
  replied: { label: "ردوا", value: (row: CompanyStats) => share(row.replied, row.reached) },
  failed: { label: "فشلت", value: (row: CompanyStats) => share(row.failed, attempts(row)) },
  optedOut: { label: "وقفوا الرسايل", value: (row: CompanyStats) => row.optedOut },
  waiting: { label: "مستنيين رد", value: (row: CompanyStats) => row.waiting },
  replyMinutes: { label: "زمن الرد", value: (row: CompanyStats) => row.replyMinutes },
  cost: { label: "التكلفة", value: (row: CompanyStats) => row.cost },
} as const;
type Column = keyof typeof COLUMNS;
const search = z.object({
  days: z.coerce.number().pipe(z.union([z.literal(7), z.literal(30), z.literal(90)])).catch(30),
  sort: z.enum(Object.keys(COLUMNS) as [Column, ...Column[]]).catch("reached"),
});

const attempts = (row: CompanyStats) => row.sent + row.delivered + row.read + row.replied + row.failed;
const number = (value: number) => value.toLocaleString("en");
const percent = (value: number | null) => (value === null ? "-" : `${Math.round(value * 100)}%`);
const money = (value: number) => `$${value.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
function duration(minutes: number | null) {
  if (minutes === null) return "-";
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} دقيقة`;
  if (minutes < 48 * 60) return `${(minutes / 60).toFixed(1).replace(/\.0$/, "")} ساعة`;
  return `${Math.round(minutes / 1440)} يوم`;
}
/** مجموع خانة واحدة في كل الشركات */
const sum = (rows: CompanyStats[], pick: (row: CompanyStats) => number) => rows.reduce((total, row) => total + pick(row), 0);

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requireUser();
  const companies = await companiesOf(user);
  if (!user.owner && companies.length === 1) redirect(`/c/${companies[0]!.workspace.id}${companies[0]!.role === "agent" ? "/inbox" : ""}`);
  if (!companies.length)
    return user.owner ? (
      <Empty title="ضيف أول شركة"><Link href="/companies/new" className="btn btn-main mt-3">إضافة شركة</Link></Empty>
    ) : (
      <Empty title="مفيش شركات متاحة ليك">اطلب من المالك يديك صلاحية على الشركة.</Empty>
    );

  const { days, sort } = search.parse(await searchParams);
  const nameOf = new Map(companies.map(({ workspace }) => [workspace.id, workspace.name]));
  // الموظف بيشوف محادثات الشركة بس، فأرقامها ما تظهرلوش
  const managed = companies.filter(({ role }) => role !== "agent").map(({ workspace }) => workspace.id);
  const others = companies.filter(({ role }) => role === "agent");
  const [stats, issues] = await Promise.all([companyStats(managed, days), companyIssues(managed)]);
  const order = COLUMNS[sort].value;
  const rows = stats.toSorted((a, b) => (order(b) ?? -1) - (order(a) ?? -1) || nameOf.get(a.id)!.localeCompare(nameOf.get(b.id)!, "ar"));
  const reached = sum(stats, (row) => row.reached);
  const totals = {
    total: sum(stats, attempts),
    queued: 0,
    skipped: 0,
    sent: sum(stats, (row) => row.sent),
    delivered: sum(stats, (row) => row.delivered),
    read: sum(stats, (row) => row.read),
    replied: sum(stats, (row) => row.replied),
    failed: sum(stats, (row) => row.failed),
  };
  const unpriced = stats.filter((row) => row.unpriced > 0);

  return (
    <>
      <PageHead title={managed.length ? "أداء الشركات" : "الشركات"}>
        {user.owner && <Link href="/companies/new" className="btn btn-main">إضافة شركة</Link>}
      </PageHead>

      {managed.length > 0 && (
        <>
          <nav className="mb-4 flex flex-wrap items-center gap-1 text-sm" aria-label="الفترة">
            {PERIODS.map((period) => (
              <Link key={period} href={`/?days=${period}&sort=${sort}`} aria-current={period === days ? "true" : undefined} className={`flex min-h-10 items-center rounded-lg px-3 ${period === days ? "bg-petrol text-white" : "text-muted hover:bg-petrol-soft"}`}>آخر {period} {period === 7 ? "أيام" : "يوم"}</Link>
            ))}
          </nav>

          <section className="panel mb-6">
            <h2 className="mb-4">
              {reached
                ? `${number(reached)} رسالة حملات وصلت، ${percent(share(sum(stats, (row) => row.opened), reached))} اتقرت و${percent(share(totals.replied, reached))} جالها رد`
                : "مفيش رسايل حملات وصلت في الفترة دي"}
            </h2>
            <DeliveryTrack totals={totals} legend />
          </section>

          {issues.length > 0 && (
            <section className="panel mb-6">
              <h2 className="mb-2">محتاجين تدخل</h2>
              <ul className="divide-y divide-line text-sm">
                {issues.map((issue) => (
                  <li key={issue.id + issue.text} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                    <Link href={`/c/${issue.id}${issue.href}`} className="link shrink-0">{nameOf.get(issue.id)}</Link>
                    <span className="min-w-0 break-words">{issue.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="panel overflow-x-auto p-0">
            <table className="grid-table">
              <caption className="sr-only">مقارنة الشركات</caption>
              <thead>
                <tr>
                  <th>الشركة</th>
                  <th>التوصيل</th>
                  {(Object.keys(COLUMNS) as Column[]).map((key) => (
                    <th key={key} aria-sort={key === sort ? "descending" : undefined}>
                      <Link href={`/?days=${days}&sort=${key}`} scroll={false} className={`hover:text-petrol ${key === sort ? "font-semibold text-petrol underline underline-offset-8" : ""}`}>{COLUMNS[key].label}</Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="min-w-40">
                      <Link href={`/c/${row.id}`} className="link">{nameOf.get(row.id)}</Link>
                      <span className="block text-xs text-muted">{number(row.subscribed)} عميل موافق</span>
                    </td>
                    <td className="w-1/5 min-w-36"><DeliveryTrack totals={{ ...row, total: attempts(row), queued: 0, skipped: 0 }} /></td>
                    <td>{number(row.reached)}</td>
                    <td>{percent(share(row.opened, row.reached))}</td>
                    <td className="whitespace-nowrap">
                      {percent(share(row.replied, row.reached))}
                      {row.before.reached > 0 && <span className="block text-xs text-muted">كانت {percent(share(row.before.replied, row.before.reached))}</span>}
                    </td>
                    <td>{percent(share(row.failed, attempts(row)))}</td>
                    <td>{number(row.optedOut)}</td>
                    <td>{row.waiting ? <Link href={`/c/${row.id}/inbox`} className="link">{number(row.waiting)}</Link> : 0}</td>
                    <td className="whitespace-nowrap">{duration(row.replyMinutes)}</td>
                    <td>{row.unpriced ? <Link href={`/c/${row.id}/settings`} className="link whitespace-nowrap">حدد السعر</Link> : money(row.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <p className="hint mt-3 max-w-3xl">
            نسب القراية والرد من الرسايل اللي وصلت، و«كانت» هي نفس النسبة في فترة زيها قبلها مباشرة. زمن الرد: نص الردود كانت في المدة دي أو أسرع، من غير الردود التلقائية.
            التكلفة تقديرية من الأسعار المكتوبة في إعدادات كل شركة{unpriced.length === 0 && `، ومجموعها ${money(sum(stats, (row) => row.cost))}`}.
          </p>
        </>
      )}

      {others.length > 0 && (
        <section className={`panel ${managed.length ? "mt-6" : ""}`}>
          <h2 className="mb-2">{managed.length ? "شركات بترد على محادثاتها" : "اختار الشركة"}</h2>
          <ul className="divide-y divide-line text-sm">
            {others.map(({ workspace }) => (
              <li key={workspace.id}><Link href={`/c/${workspace.id}/inbox`} className="link flex min-h-12 items-center">{workspace.name}</Link></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
