import { Link } from "@/components/link";
import { importContactsAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { requireManager } from "@/server/auth";

export const metadata = { title: "استيراد عملاء" };

export default async function ImportPage() {
  await requireManager();
  return (
    <>
      <PageHead title="استيراد عملاء من ملف" note={<>لو بياناتك على Google Sheets أو monday، <Link href="/automation" className="link">اعمل مزامنة تلقائية</Link> أحسن.</>} />
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel">
          <ActionForm action={importContactsAction} submit="استيراد" pendingText="بنستورد..." resetOnOk>
            <label className="block">
              <span className="label">ملف CSV</span>
              <input className="field" type="file" name="file" accept=".csv,text/csv" required />
              <span className="hint block">من Excel: حفظ باسم، ثم CSV UTF-8. أقصى حجم 5 ميجا.</span>
            </label>
            <label className="block">
              <span className="label">وسوم لكل اللي في الملف (اختياري)</span>
              <input className="field" name="tags" placeholder="معرض ديسمبر" />
            </label>
            <fieldset className="space-y-3 rounded-lg bg-canvas p-4">
              <label className="flex items-start gap-3 text-sm leading-6">
                <input type="checkbox" name="consent" className="mt-1 size-4 accent-petrol" />
                العملاء دول وافقوا يستقبلوا رسايل تسويقية على واتساب
              </label>
              <label className="block">
                <span className="label">وافقوا فين؟</span>
                <input className="field" name="consentSource" placeholder="فورم الموقع" />
              </label>
              <p className="hint">من غير الموافقة العملاء هيتضافوا، بس الحملات التسويقية مش هتروح لهم.</p>
            </fieldset>
          </ActionForm>
        </section>
        <section className="panel text-sm leading-7">
          <h2 className="mb-2">شكل الملف</h2>
          <p>أول صف أسماء الأعمدة. عمود <b>الرقم</b> بس هو المطلوب، و<b>الاسم</b> و<b>الشركة</b> و<b>الوسوم</b> بيتعرفوا لوحدهم.</p>
          <p className="mt-2">أي عمود تاني زي المدينة أو آخر منتج بيتحفظ مع العميل، وتقدر تستخدمه جوه الرسالة أو تختار بيه العملاء.</p>
          <div className="mt-4 overflow-x-auto rounded-lg border border-line">
            <table className="grid-table">
              <thead><tr><th>الرقم</th><th>الاسم</th><th>الوسوم</th><th>المدينة</th></tr></thead>
              <tbody>
                <tr><td dir="ltr">01001234567</td><td>منى عادل</td><td>جملة | قديم</td><td>طنطا</td></tr>
                <tr><td dir="ltr">+966501234567</td><td>سعد</td><td>جملة</td><td>جدة</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
