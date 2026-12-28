import { asc } from "drizzle-orm";
import { addPersonAction, saveAccessAction, togglePersonAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { db } from "@/db";
import { memberships, users, workspaces } from "@/db/schema";
import { requireOwner } from "@/server/auth";
import { AccessFields } from "./access-fields";

export const metadata = { title: "الفريق" };

const ROLES = { admin: "مدير", agent: "موظف مبيعات" };

export default async function TeamPage() {
  const me = await requireOwner();
  const [people, companies, links] = await Promise.all([
    db.select().from(users).orderBy(asc(users.createdAt)),
    db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).orderBy(asc(workspaces.name)),
    db.select().from(memberships),
  ]);
  const linksOf = Map.groupBy(links, (link) => link.userId);
  const nameOf = new Map(companies.map((company) => [company.id, company.name]));
  return (
    <>
      <PageHead title="الفريق" note="كل واحد بيشوف الشركات المحددة له بس، سواء من فريقك أو من فريق الشركة نفسها." />
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel">
          <ul className="divide-y divide-line">
            {people.map((person) => {
              const access = linksOf.get(person.id) ?? [];
              return (
                <li key={person.id} className="py-4 text-sm first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={person.active ? "font-medium" : "text-muted line-through"}>{person.name}</p>
                      <p className="text-xs text-muted"><bdi>{person.email}</bdi></p>
                      <p className="mt-1 leading-6">
                        {person.owner
                          ? "مالك، كل الشركات"
                          : access.map((link) => `${nameOf.get(link.workspaceId)} (${ROLES[link.role]})`).join("، ") || "مالوش دخول على أي شركة"}
                      </p>
                    </div>
                    {person.id !== me.id && (
                      <form action={togglePersonAction}><input type="hidden" name="id" value={person.id} /><button className="link min-h-8">{person.active ? "إيقاف الحساب" : "تفعيل الحساب"}</button></form>
                    )}
                  </div>
                  {person.id !== me.id && (
                    <details className="mt-1">
                      <summary className="link flex min-h-8 w-fit items-center">تعديل الصلاحيات</summary>
                      <ActionForm action={saveAccessAction} submit="حفظ الصلاحيات" className="mt-2 space-y-4 rounded-lg bg-canvas p-4">
                        <input type="hidden" name="id" value={person.id} />
                        <AccessFields companies={companies} owner={person.owner} access={Object.fromEntries(access.map((link) => [link.workspaceId, link.role]))} />
                      </ActionForm>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <section className="panel">
          <h2 className="mb-4">إضافة شخص</h2>
          <ActionForm action={addPersonAction} submit="إضافة الشخص" resetOnOk>
            <label className="block"><span className="label">الاسم</span><input className="field" name="name" autoComplete="off" required /></label>
            <label className="block"><span className="label">الإيميل</span><input className="field" name="email" type="email" dir="ltr" autoComplete="off" required /></label>
            <label className="block"><span className="label">كلمة سر مبدئية</span><input className="field" name="password" type="password" dir="ltr" autoComplete="new-password" minLength={10} required /></label>
            <AccessFields companies={companies} owner={false} access={{}} />
            <p className="hint">موظف المبيعات بيشوف المحادثات وجهات الاتصال. المدير بيشوف كل حاجة في الشركة.</p>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
