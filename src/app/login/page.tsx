import { redirect } from "next/navigation";
import { loginAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { Gate } from "@/components/gate";
import { db } from "@/db";
import { users } from "@/db/schema";
import { currentSession } from "@/server/auth";

export const metadata = { title: "تسجيل الدخول" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await currentSession()) redirect("/");
  const [anyone] = await db.select({ id: users.id }).from(users).limit(1);
  if (!anyone) redirect("/setup");
  return (
    <Gate title="تسجيل الدخول">
      <ActionForm action={loginAction} submit="دخول">
        <label className="block">
          <span className="label">الإيميل</span>
          <input className="field" name="email" type="email" autoComplete="username" dir="ltr" required />
        </label>
        <label className="block">
          <span className="label">كلمة السر</span>
          <input className="field" name="password" type="password" autoComplete="current-password" dir="ltr" required />
        </label>
      </ActionForm>
    </Gate>
  );
}
