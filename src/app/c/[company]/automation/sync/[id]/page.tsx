import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";
import { refreshSyncColumnsAction, saveSyncAction, syncControlAction } from "@/app/actions";
import { ActionForm, ConfirmButton } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { db } from "@/db";
import { syncs } from "@/db/schema";
import { guessMapping } from "@/lib/guess-mapping";
import { requireManager } from "@/server/auth";

export const metadata = { title: "أعمدة المزامنة" };

export default async function SyncPage({ params }: { params: Promise<{ id: string }> }) {
  const { workspace } = await requireManager();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [sync] = await db.select().from(syncs).where(and(eq(syncs.id, id), eq(syncs.workspaceId, workspace.id)));
  if (!sync) notFound();
  const mapping = sync.mapping ?? guessMapping(sync.columns);
  const pick = (name: string, label: string, value: string, empty = "مش موجود") => (
    <label className="block">
      <span className="label">{label}</span>
      <select className="field" name={name} defaultValue={value}>
        <option value="">{empty}</option>
        {sync.columns.map((column) => <option key={column.id} value={column.id}>{column.title}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <PageHead title={sync.name} note="حدد كل عمود معناه إيه. الأعمدة اللي ما تختارهاش بتتحفظ كبيانات إضافية على العميل.">
        <ActionForm action={refreshSyncColumnsAction} submit="تحديث قايمة الأعمدة" buttonClass="btn btn-quiet" className=""><input type="hidden" name="id" value={sync.id} /></ActionForm>
      </PageHead>
      <section className="panel max-w-3xl">
        <ActionForm action={saveSyncAction} submit="حفظ وبدء المزامنة" className="space-y-6">
          <input type="hidden" name="id" value={sync.id} />
          <div className="grid gap-4 sm:grid-cols-3">
            {pick("phone", "رقم الموبايل", mapping.phone, "اختار العمود")}
            {pick("name", "الاسم", mapping.name)}
            {pick("company", "الشركة", mapping.company)}
          </div>
          <fieldset>
            <legend className="label">أعمدة تتحول لوسوم</legend>
            <p className="hint mb-2">قيمة العمود بتبقى وسم تختار بيه العملاء وقت الإرسال. لو القيمة اتغيرت في المصدر، الوسم بيتغير معاها.</p>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              {sync.columns.map((column) => (
                <label key={column.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-petrol" name="tags" value={column.id} defaultChecked={mapping.tags.includes(column.id)} />{column.title}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-3 rounded-lg bg-canvas p-4">
            <legend className="sr-only">الموافقة</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className="label">الموافقة على الرسايل التسويقية</span>
                <select className="field" name="consent" defaultValue={mapping.consent}>
                  <option value="none">مش متسجلة، ما يتبعتلهمش تسويق</option>
                  <option value="all">كل اللي في المصدر وافقوا</option>
                  <option value="column">حسب عمود فيه نعم أو لا</option>
                </select>
              </label>
              {pick("consentColumn", "عمود الموافقة", mapping.consentColumn, "من غير")}
            </div>
            <label className="block"><span className="label">وافقوا فين؟</span><input className="field" name="consentSource" defaultValue={mapping.consentSource} placeholder="فورم الموقع" /></label>
            <p className="hint">العميل اللي وقف الرسايل من واتساب بيفضل واقف مهما كان المكتوب في المصدر.</p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className="label">يتحدث كل</span>
              <select className="field" name="everyMinutes" defaultValue={sync.everyMinutes}>
                <option value="5">5 دقايق</option><option value="15">15 دقيقة</option><option value="60">ساعة</option><option value="1440">يوم</option>
              </select>
            </label>
            <label className="flex items-start gap-3 self-end pb-2 text-sm leading-6">
              <input type="checkbox" name="twoWay" className="mt-1 size-4 accent-petrol" defaultChecked={mapping.twoWay} />
              في الاتجاهين: العميل الجديد في البرنامج أو من واتساب يتضاف للمصدر
            </label>
          </div>
        </ActionForm>
      </section>
      <form action={syncControlAction} className="mt-6">
        <input type="hidden" name="id" value={sync.id} />
        <input type="hidden" name="action" value="delete" />
        <ConfirmButton className="btn btn-risk" message="المزامنة هتقف والمفتاح هيتمسح. العملاء اللي اتضافوا هيفضلوا موجودين.">فصل المصدر</ConfirmButton>
      </form>
    </>
  );
}
