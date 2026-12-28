import { redirect } from "next/navigation";
import { setupAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { Gate } from "@/components/gate";
import { db } from "@/db";
import { users } from "@/db/schema";

export const metadata = { title: "إعداد البرنامج" };
export const dynamic = "force-dynamic";

const FIELDS = [
  { name: "company", label: "أول شركة هتديرها", type: "text", autoComplete: "organization" },
  { name: "name", label: "اسمك", type: "text", autoComplete: "name" },
  { name: "email", label: "الإيميل", type: "email", autoComplete: "username" },
  { name: "password", label: "كلمة السر (10 حروف على الأقل)", type: "password", autoComplete: "new-password" },
  { name: "setupKey", label: "مفتاح الإعداد (SETUP_KEY)", type: "password", autoComplete: "off" },
];

export default async function SetupPage() {
  const [anyone] = await db.select({ id: users.id }).from(users).limit(1);
  if (anyone) redirect("/login");
  return (
    <Gate title="إنشاء حساب المالك">
      <ActionForm action={setupAction} submit="إنشاء الحساب">
        {FIELDS.map(({ label, ...input }) => (
          <label key={input.name} className="block">
            <span className="label">{label}</span>
            <input className="field" dir={input.type === "text" ? undefined : "ltr"} required {...input} />
          </label>
        ))}
      </ActionForm>
    </Gate>
  );
}
