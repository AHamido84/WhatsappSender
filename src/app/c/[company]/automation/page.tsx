import { asc, eq } from "drizzle-orm";
import { Link } from "@/components/link";
import { addQuickReplyAction, addRuleAction, deleteReplyAction, syncControlAction, toggleRuleAction } from "@/app/actions";
import { ActionForm, ConfirmButton } from "@/components/form";
import { LiveRefresh } from "@/components/live";
import { PageHead } from "@/components/page-head";
import { db } from "@/db";
import { autoRules, quickReplies, syncs, tags } from "@/db/schema";
import { formatDate } from "@/lib/time";
import { requireManager } from "@/server/auth";

export const metadata = { title: "الأتمتة" };

export default async function AutomationPage() {
  const { workspace } = await requireManager();
  const [sources, rules, ready] = await Promise.all([
    db.select().from(syncs).where(eq(syncs.workspaceId, workspace.id)).orderBy(asc(syncs.createdAt)),
    db.select({ rule: autoRules, tag: tags.name }).from(autoRules).leftJoin(tags, eq(tags.id, autoRules.tagId)).where(eq(autoRules.workspaceId, workspace.id)).orderBy(asc(autoRules.createdAt)),
    db.select().from(quickReplies).where(eq(quickReplies.workspaceId, workspace.id)).orderBy(asc(quickReplies.title)),
  ]);
  const remove = (kind: string, id: string) => (
    <form action={deleteReplyAction}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <ConfirmButton className="link text-brick" message="هيتمسح نهائيًا.">مسح</ConfirmButton>
    </form>
  );

  return (
    <>
      <PageHead title="الأتمتة" />
      {sources.length > 0 && <LiveRefresh seconds={10} />}
      <section className="panel mb-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2>مزامنة جهات الاتصال</h2>
            <p className="mt-1 text-sm text-muted">العملاء ووسومهم بيتحدثوا لوحدهم من الشيت أو البورد.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/automation/connect?kind=google_sheet" className="btn btn-main">ربط Google Sheets</Link>
            <Link href="/automation/connect?kind=monday" className="btn btn-main">ربط monday</Link>
          </div>
        </div>
        {sources.length === 0 && <p className="text-sm text-muted">لسه مفيش مصدر مربوط.</p>}
        <ul className="divide-y divide-line">
          {sources.map((sync) => (
            <li key={sync.id} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{sync.name}{sync.tab && ` / ${sync.tab}`}</p>
                <p className="text-muted">
                  {sync.kind === "monday" ? "monday" : "Google Sheets"}،{" "}
                  {!sync.mapping ? "محتاج تحديد الأعمدة" : !sync.active ? "متوقفة" : sync.lastRunAt ? `آخر مزامنة ${formatDate(sync.lastRunAt, workspace.timezone)}` : "أول مزامنة هتبدأ حالًا"}
                </p>
                {sync.lastError ? <p className="text-brick">{sync.lastError}</p> : sync.lastResult && <p>{sync.lastResult}</p>}
              </div>
              <form action={syncControlAction} className="flex flex-wrap gap-2">
                <input type="hidden" name="id" value={sync.id} />
                {sync.mapping && <button className="btn btn-quiet" name="action" value="run">زامن دلوقتي</button>}
                {sync.mapping && <button className="btn btn-quiet" name="action" value="toggle">{sync.active ? "إيقاف" : "تشغيل"}</button>}
                <Link href={`/automation/sync/${sync.id}`} className="btn btn-quiet">الأعمدة</Link>
              </form>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <section className="panel">
          <h2>الردود التلقائية</h2>
          <p className="mb-4 mt-1 text-sm text-muted">كلمة «إيقاف» شغالة دايمًا وبتخرج العميل من التسويق.</p>
          <ul className="mb-5 divide-y divide-line text-sm">
            {rules.map(({ rule, tag }) => (
              <li key={rule.id} className={`py-3 ${rule.active ? "" : "opacity-60"}`}>
                <p className="font-medium">{rule.trigger === "first_message" ? "أول رسالة من العميل" : `لو كتب: ${rule.keywords.join("، ")}`}</p>
                <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-muted">{rule.reply}</p>
                <div className="mt-2 flex items-center gap-4">
                  {tag && <span className="chip">يضيف وسم {tag}</span>}
                  <form action={toggleRuleAction}><input type="hidden" name="id" value={rule.id} /><button className="link">{rule.active ? "إيقاف" : "تشغيل"}</button></form>
                  {remove("rule", rule.id)}
                </div>
              </li>
            ))}
          </ul>
          <ActionForm action={addRuleAction} submit="تشغيل الرد" resetOnOk>
            <label className="block"><span className="label">يشتغل إمتى</span>
              <select className="field" name="trigger"><option value="keyword">العميل كتب كلمة معينة</option><option value="first_message">أول رسالة من العميل</option></select>
            </label>
            <label className="block"><span className="label">الكلمات (للاختيار الأول)</span><input className="field" name="keywords" placeholder="السعر، بكام، الأسعار" /></label>
            <label className="block"><span className="label">نص الرد</span><textarea className="field" name="reply" rows={3} required /></label>
            <label className="block"><span className="label">ضيف وسم للعميل (اختياري)</span><input className="field" name="tag" placeholder="مهتم بالسعر" /></label>
          </ActionForm>
        </section>
        <section className="panel">
          <h2>الردود الجاهزة</h2>
          <p className="mb-4 mt-1 text-sm text-muted">بتظهر لفريق المبيعات فوق خانة الرد في المحادثات.</p>
          <ul className="mb-5 divide-y divide-line text-sm">
            {ready.map((item) => (
              <li key={item.id} className="flex justify-between gap-3 py-3">
                <div className="min-w-0"><p className="font-medium">{item.title}</p><p className="mt-1 line-clamp-2 whitespace-pre-wrap text-muted">{item.body}</p></div>
                {remove("quick", item.id)}
              </li>
            ))}
          </ul>
          <ActionForm action={addQuickReplyAction} submit="حفظ الرد" resetOnOk>
            <label className="block"><span className="label">العنوان</span><input className="field" name="title" placeholder="طرق الدفع" required /></label>
            <label className="block"><span className="label">نص الرد</span><textarea className="field" name="body" rows={3} required /></label>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
