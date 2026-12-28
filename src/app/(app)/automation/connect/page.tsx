import { addSyncAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { requireManager } from "@/server/auth";

export const metadata = { title: "ربط مصدر عملاء" };

export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireManager();
  const monday = (await searchParams).kind === "monday";
  return (
    <>
      <PageHead title={monday ? "ربط بورد monday" : "ربط Google Sheets"} />
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel">
          <ActionForm action={addSyncAction} submit="ربط وقراءة الأعمدة" pendingText="بنقرا الأعمدة...">
            <input type="hidden" name="kind" value={monday ? "monday" : "google_sheet"} />
            <label className="block">
              <span className="label">{monday ? "رابط البورد" : "رابط الشيت"}</span>
              <input className="field" name="link" dir="ltr" placeholder={monday ? "https://company.monday.com/boards/1234567890" : "https://docs.google.com/spreadsheets/d/..."} required />
            </label>
            {!monday && (
              <label className="block">
                <span className="label">اسم الورقة (اختياري)</span>
                <input className="field" name="tab" />
                <span className="hint block">لو سبتها فاضية هناخد أول ورقة.</span>
              </label>
            )}
            <label className="block">
              <span className="label">{monday ? "مفتاح monday (API token)" : "محتوى ملف حساب الخدمة (JSON)"}</span>
              {monday ? (
                <input className="field" name="secret" type="password" dir="ltr" autoComplete="off" required />
              ) : (
                <textarea className="field" name="secret" dir="ltr" rows={6} autoComplete="off" spellCheck={false} placeholder='{ "type": "service_account", ... }' required />
              )}
              <span className="hint block">بيتحفظ مشفر وما بيظهرش تاني.</span>
            </label>
          </ActionForm>
        </section>
        <section className="panel text-sm leading-7">
          <h2 className="mb-2">تجيب المفتاح منين</h2>
          {monday ? (
            <ol className="list-decimal space-y-1 ps-5">
              <li>افتح monday واضغط على صورتك، ثم Developers.</li>
              <li>افتح API token وانسخ المفتاح.</li>
              <li>المفتاح بيشوف نفس البوردات اللي حسابك بيشوفها.</li>
            </ol>
          ) : (
            <ol className="list-decimal space-y-1 ps-5">
              <li>من Google Cloud فعّل Google Sheets API في مشروعك.</li>
              <li>اعمل Service Account، ومنه Keys، ثم Add key بنوع JSON.</li>
              <li>افتح الملف اللي اتحمل وانسخ محتواه كله هنا.</li>
              <li>شارك الشيت مع الإيميل المكتوب في client_email بصلاحية محرر.</li>
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
