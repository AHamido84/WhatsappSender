import { and, asc, eq, gt, sql } from "drizzle-orm";
import { Link } from "@/components/link";
import { PageHead } from "@/components/page-head";
import { CampaignBadge, DeliveryTrack } from "@/components/status";
import { db } from "@/db";
import { channels, contacts, conversations } from "@/db/schema";
import { formatDate } from "@/lib/time";
import { requireManager } from "@/server/auth";
import { listCampaigns, workspaceTotals } from "@/server/reports";

export const metadata = { title: "الرئيسية" };

export default async function HomePage() {
  const { workspace, user } = await requireManager();
  const [linked, [people], waiting, recent, month] = await Promise.all([
    db.select().from(channels).where(eq(channels.workspaceId, workspace.id)),
    db
      .select({ total: sql<number>`count(*)::int`, subscribed: sql<number>`(count(*) filter (where ${contacts.consent} = 'subscribed'))::int` })
      .from(contacts)
      .where(eq(contacts.workspaceId, workspace.id)),
    db
      .select({ conversation: conversations, name: contacts.name, phone: contacts.phone, username: contacts.username })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .where(and(eq(conversations.workspaceId, workspace.id), eq(conversations.open, true), gt(conversations.unread, 0)))
      .orderBy(asc(conversations.lastInboundAt))
      .limit(6),
    listCampaigns(workspace.id, 5),
    workspaceTotals(workspace.id),
  ]);
  const steps = [
    { done: linked.length > 0, label: "اربط رقم واتساب من ميتا", href: "/settings" },
    { done: people!.total > 0, label: "ضيف عملاءك من ملف أو Google Sheets أو monday", href: "/contacts/import" },
    { done: recent.length > 0, label: "ابعت أول حملة", href: "/campaigns/new" },
  ];
  const problem = linked.find((channel) => channel.lastError);

  return (
    <>
      <PageHead title={`أهلًا ${user.name}`} note={`${people!.total.toLocaleString("en")} جهة اتصال، منهم ${people!.subscribed.toLocaleString("en")} موافقين على الرسايل`}>
        <Link href="/campaigns/new" className="btn btn-main">حملة جديدة</Link>
      </PageHead>

      {problem && (
        <p className="mb-6 rounded-xl bg-mango-soft px-4 py-3 text-sm">
          {problem.displayPhone}: {problem.lastError} <Link href="/settings" className="link">افتح الإعدادات</Link>
        </p>
      )}

      {steps.some((step) => !step.done) && (
        <section className="panel mb-6">
          <h2>خطوات البداية</h2>
          <ol className="mt-3 space-y-1">
            {steps.map((step, index) => (
              <li key={step.href} className="flex min-h-10 items-center gap-3 text-sm">
                <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${step.done ? "bg-leaf-soft text-leaf" : "bg-petrol text-white"}`}>
                  {step.done ? "✓" : index + 1}
                </span>
                {step.done ? <span className="text-muted">{step.label}</span> : <Link href={step.href} className="link">{step.label}</Link>}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="panel mb-6">
        <h2 className="mb-4">
          رسايل الحملات في آخر 30 يوم: {month.total.toLocaleString("en")}
        </h2>
        <DeliveryTrack totals={month} legend />
      </section>

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel">
          <div className="mb-3 flex justify-between"><h2>آخر الحملات</h2><Link href="/campaigns" className="link text-sm">كل الحملات</Link></div>
          {recent.length === 0 && <p className="text-sm text-muted">الحملات هتظهر هنا بعد أول إرسال.</p>}
          <ul className="divide-y divide-line">
            {recent.map(({ campaign, totals }) => (
              <li key={campaign.id} className="space-y-2 py-3">
                <div className="flex items-center justify-between gap-3">
                  <Link href={`/campaigns/${campaign.id}`} className="link truncate">{campaign.name}</Link>
                  <CampaignBadge status={campaign.status} />
                </div>
                <DeliveryTrack totals={totals} />
              </li>
            ))}
          </ul>
        </section>
        <section className="panel">
          <h2 className="mb-3">عملاء مستنيين رد</h2>
          {waiting.length === 0 && <p className="text-sm text-muted">مفيش حد مستني. أول ما عميل يبعت هيظهر هنا.</p>}
          <ul className="divide-y divide-line">
            {waiting.map(({ conversation, name, phone, username }) => (
              <li key={conversation.id} className="py-3 text-sm">
                <Link href={`/inbox?c=${conversation.id}`} className="block">
                  <span className="flex justify-between gap-3">
                    <span className="truncate font-medium">{name || phone || username || "عميل"}</span>
                    <span className="shrink-0 text-xs text-muted">{conversation.lastInboundAt && formatDate(conversation.lastInboundAt, workspace.timezone)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-muted">{conversation.preview}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
