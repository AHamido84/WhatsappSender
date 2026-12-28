import { Link } from "@/components/link";
import { LiveRefresh } from "@/components/live";
import { Empty, PageHead } from "@/components/page-head";
import { CampaignBadge, DeliveryTrack } from "@/components/status";
import { formatDate } from "@/lib/time";
import { requireManager } from "@/server/auth";
import { listCampaigns } from "@/server/reports";

export const metadata = { title: "الحملات" };

export default async function CampaignsPage() {
  const { workspace } = await requireManager();
  const list = await listCampaigns(workspace.id, 100);
  return (
    <>
      <PageHead title="الحملات"><Link href="/campaigns/new" className="btn btn-main">حملة جديدة</Link></PageHead>
      {list.some(({ campaign }) => campaign.status === "running") && <LiveRefresh seconds={5} />}
      {list.length === 0 ? (
        <Empty title="ابعت أول حملة">اختار قالب معتمد من ميتا، وحدد العملاء بالوسم، وشوف مين قرا ومين رد.</Empty>
      ) : (
        <div className="panel overflow-x-auto p-0">
          <table className="grid-table">
            <thead><tr><th>الحملة</th><th>الحالة</th><th>البداية</th><th>العملاء</th><th>ردوا</th><th className="w-1/4">التوصيل</th></tr></thead>
            <tbody>
              {list.map(({ campaign, template, totals }) => (
                <tr key={campaign.id}>
                  <td><Link href={`/campaigns/${campaign.id}`} className="link">{campaign.name}</Link><span className="block text-xs text-muted" dir="ltr">{template}</span></td>
                  <td><CampaignBadge status={campaign.status} /></td>
                  <td className="whitespace-nowrap">{formatDate(campaign.startAt, workspace.timezone)}</td>
                  <td>{totals.total.toLocaleString("en")}</td>
                  <td>{totals.replied.toLocaleString("en")}</td>
                  <td className="min-w-40"><DeliveryTrack totals={totals} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
