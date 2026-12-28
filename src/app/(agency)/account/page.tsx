import { changePasswordAction, logoutAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { requireUser } from "@/server/auth";

export const metadata = { title: "حسابي" };

export default async function AccountPage() {
  const user = await requireUser();
  return (
    <>
      <PageHead title="حسابي" note={<>{user.name}، <bdi>{user.email}</bdi></>} />
      <section className="panel max-w-xl">
        <h2 className="mb-4">كلمة السر</h2>
        <ActionForm action={changePasswordAction} submit="تغيير كلمة السر" resetOnOk>
          <label className="block"><span className="label">كلمة السر الحالية</span><input className="field" name="current" type="password" autoComplete="current-password" dir="ltr" required /></label>
          <label className="block"><span className="label">كلمة السر الجديدة</span><input className="field" name="password" type="password" autoComplete="new-password" minLength={10} dir="ltr" required /></label>
        </ActionForm>
      </section>
      <form action={logoutAction} className="mt-6 lg:hidden"><button className="btn btn-quiet">تسجيل خروج</button></form>
    </>
  );
}
