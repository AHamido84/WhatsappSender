import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Link } from "@/components/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { campaignControlAction } from "@/app/actions";
import { Bubble } from "@/components/bubble";
import { ConfirmButton } from "@/components/form";
import { LiveRefresh } from "@/components/live";
import { PageHead } from "@/components/page-head";
import { CampaignBadge, DeliveryTrack } from "@/components/status";
import { db } from "@/db";
import { campaigns, channels, contacts, recipients, templates } from "@/db/schema";
import { renderTemplate } from "@/lib/template";
import { formatDate } from "@/lib/time";
import { requireManager } from "@/server/auth";
import { campaignTotals, NO_TOTALS } from "@/server/reports";

export const metadata = { title: "تقرير الحملة" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { workspace } = await requireManager();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [row] = await db
    .select({ campaign: campaigns, template: templates, phone: channels.displayPhone, now: sql`now()`.mapWith(campaigns.createdAt) })
    .from(campaigns)
    .innerJoin(templates, eq(templates.id, campaigns.templateId))
    .innerJoin(channels, eq(channels.id, campaigns.channelId))
    .where(and(eq(campaigns.id, id), eq(campaigns.workspaceId, workspace.id)));
  if (!row) notFound();
  const { campaign, template, phone } = row;
  const [byId, reasons, problems] = await Promise.all([
    campaignTotals([id]),
    db
      .select({ error: recipients.error, count: sql<number>`count(*)::int` })
      .from(recipients)
      .where(and(eq(recipients.campaignId, id), inArray(recipients.status, ["failed", "skipped"])))
      .groupBy(recipients.error)
      .orderBy(sql`count(*) desc`),
    db
      .select({ id: contacts.id, name: contacts.name, phone: contacts.phone, error: recipients.error })
      .from(recipients)
      .innerJoin(contacts, eq(contacts.id, recipients.contactId))
      .where(and(eq(recipients.campaignId, id), eq(recipients.status, "failed")))
      .orderBy(asc(contacts.name))
      .limit(50),
  ]);
  const totals = byId.get(id) ?? NO_TOTALS;
  const reached = totals.delivered + totals.read + totals.replied;
  const percent = (part: number) => (reached ? `${Math.round((part / reached) * 100)}%` : "0%");
  // التوصيل والقراءة بيكملوا بعد آخر رسالة، فبنفضل نحدث بسرعة شوية
  const recent = campaign.finishedAt && campaign.finishedAt > new Date(row.now.getTime() - 3_600_000);
  const refresh = campaign.status === "running" || campaign.status === "scheduled" ? 3 : recent ? 5 : 30;
  const control = (action: string, label: string, tone: string) => (
    <form action={campaignControlAction}>
      <input type="hidden" name="id" value={id} />
      <button className={`btn ${tone}`} name="action" value={action}>{label}</button>
    </form>
  );

  return (
    <>
      <LiveRefresh seconds={refresh} />
      <PageHead
        title={<span className="flex flex-wrap items-center gap-3">{campaign.name} <CampaignBadge status={campaign.status} /></span>}
        note={<>{campaign.status === "scheduled" ? "هتبدأ" : "بدأت"} {formatDate(campaign.startAt, workspace.timezone)} من رقم <bdi dir="ltr">{phone}</bdi></>}
      >
        {campaign.status === "running" && control("pause", "إيقاف مؤقت", "btn-quiet")}
        {campaign.status === "paused" && control("resume", "استكمال الإرسال", "btn-main")}
        {["scheduled", "running", "paused"].includes(campaign.status) && (
          <form action={campaignControlAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="action" value="cancel" />
            <ConfirmButton className="btn btn-risk" message="اللي لسه ما اتبعتلهمش مش هتوصلهم الرسالة، ومش هتقدر تكمل الحملة دي تاني.">إلغاء الحملة</ConfirmButton>
          </form>
        )}
        {campaign.status === "done" && <Link href={`/campaigns/new?from=${id}`} className="btn btn-main">متابعة اللي قروا وما ردوش</Link>}
      </PageHead>

      {campaign.status === "paused" && <p className="mb-6 rounded-xl bg-mango-soft px-4 py-3 text-sm">الحملة متوقفة: {campaign.pauseReason}. صلح السبب وبعدها كمل الإرسال.</p>}
      {campaign.waitReason && <p className="mb-6 rounded-xl bg-petrol-soft px-4 py-3 text-sm">{campaign.waitReason}</p>}

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <section className="panel">
            <h2 className="mb-4">
              {reached.toLocaleString("en")} عميل وصلتهم الرسالة، {percent(totals.read + totals.replied)} قروها و{percent(totals.replied)} ردوا
            </h2>
            <DeliveryTrack totals={totals} legend />
            {totals.skipped > 0 && <p className="hint mt-4">{totals.skipped.toLocaleString("en")} عميل ما اتبعتلهمش.</p>}
          </section>
          {reasons.length > 0 && (
            <section className="panel">
              <h2 className="mb-3">أسباب عدم الإرسال</h2>
              <ul className="divide-y divide-line text-sm">
                {reasons.map((reason) => (
                  <li key={reason.error} className="flex justify-between gap-4 py-2.5"><span>{reason.error}</span><b>{reason.count.toLocaleString("en")}</b></li>
                ))}
              </ul>
              {problems.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="link w-fit">العملاء اللي فشلت رسايلهم</summary>
                  <ul className="mt-2 divide-y divide-line">
                    {problems.map((person) => (
                      <li key={person.id} className="flex flex-wrap justify-between gap-x-4 py-2">
                        <Link href={`/contacts/${person.id}`} className="link">{person.name || "من غير اسم"}</Link>
                        <bdi dir="ltr" className="text-muted">{person.phone && `+${person.phone}`}</bdi>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}
        </div>
        <section className="panel">
          <p className="mb-3 text-sm text-muted" dir="ltr">{template.name}</p>
          <Bubble
            message={renderTemplate(template.components, (key) => {
              const value = campaign.variables[key];
              return value?.source === "text" ? value.value : value ? value.fallback : "";
            })}
          />
        </section>
      </div>
    </>
  );
}
