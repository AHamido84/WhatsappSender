import { createCompanyAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { PlaceFields } from "@/components/place-fields";
import { requireOwner } from "@/server/auth";

export const metadata = { title: "شركة جديدة" };

export default async function NewCompanyPage() {
  await requireOwner();
  return (
    <>
      <PageHead title="شركة جديدة" note="بعد الإضافة هتفتح إعدادات الشركة علشان تربط رقم الواتساب بتاعها." />
      <section className="panel max-w-xl">
        <ActionForm action={createCompanyAction} submit="إضافة الشركة">
          <label className="block"><span className="label">اسم الشركة</span><input className="field" name="name" required /></label>
          <div className="grid gap-4 sm:grid-cols-2"><PlaceFields timezone="Africa/Cairo" country="EG" /></div>
        </ActionForm>
      </section>
    </>
  );
}
