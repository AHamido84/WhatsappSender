import { and, asc, eq, ne } from "drizzle-orm";
import { Link } from "@/components/link";
import { syncTemplatesAction } from "@/app/actions";
import { Bubble } from "@/components/bubble";
import { ActionForm } from "@/components/form";
import { Empty, PageHead } from "@/components/page-head";
import { db } from "@/db";
import { channels, templates } from "@/db/schema";
import { inspectTemplate, renderTemplate } from "@/lib/template";
import { formatDate } from "@/lib/time";
import { requireManager } from "@/server/auth";

export const metadata = { title: "القوالب" };

const STATUS: Record<string, [string, string]> = {
  APPROVED: ["معتمد", "bg-leaf-soft text-leaf"],
  PENDING: ["بيتراجع عند ميتا", "bg-mango-soft text-ink"],
  REJECTED: ["مرفوض", "bg-brick-soft text-brick"],
  PAUSED: ["متوقف", "bg-mango-soft text-ink"],
  DISABLED: ["مقفول", "bg-brick-soft text-brick"],
};
const CATEGORY: Record<string, string> = { MARKETING: "تسويقي", UTILITY: "خدمي", AUTHENTICATION: "كود تحقق" };

export default async function TemplatesPage() {
  const { workspace } = await requireManager();
  const [list, linked] = await Promise.all([
    db
      .select()
      .from(templates)
      .where(and(eq(templates.workspaceId, workspace.id), ne(templates.status, "DELETED")))
      .orderBy(asc(templates.name)),
    db.select().from(channels).where(eq(channels.workspaceId, workspace.id)),
  ]);
  const synced = linked.find((channel) => channel.lastSyncedAt)?.lastSyncedAt;
  return (
    <>
      <PageHead title="القوالب" note={synced ? `آخر سحب من ميتا: ${formatDate(synced, workspace.timezone)}` : undefined}>
        <a href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noreferrer" className="btn btn-quiet">إنشاء قالب عند ميتا</a>
        {linked.length > 0 && <ActionForm action={syncTemplatesAction} submit="سحب القوالب من ميتا" pendingText="بنسحب..." className="" />}
      </PageHead>
      {list.length === 0 && (
        <Empty title={linked.length ? "مفيش قوالب في حساب ميتا" : "اربط رقم واتساب الأول"}>
          {linked.length ? "اعمل قالب من مدير واتساب عند ميتا، وبعد اعتماده اسحبه من هنا." : <Link href="/settings" className="link">افتح الإعدادات واربط الرقم</Link>}
        </Empty>
      )}
      <ul className="grid items-start gap-5 md:grid-cols-2 2xl:grid-cols-3">
        {list.map((template) => {
          const { fields, unsupported } = inspectTemplate(template.category, template.components);
          const examples = new Map(fields.map((field) => [field.key, field.example]));
          const [label, tone] = STATUS[template.status] ?? [template.status, "bg-canvas text-muted"];
          return (
            <li key={template.id} className="panel space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-words" dir="ltr">{template.name}</h2>
                  <p className="mt-1 text-xs text-muted">{CATEGORY[template.category] ?? template.category}، {template.language}</p>
                </div>
                <span className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
              </div>
              <Bubble message={renderTemplate(template.components, (key) => examples.get(key) ?? "")} />
              {unsupported ? (
                <p className="text-xs text-muted">{unsupported}</p>
              ) : (
                template.status === "APPROVED" && <Link className="link text-sm" href={`/campaigns/new?template=${template.id}`}>استخدمه في حملة</Link>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
