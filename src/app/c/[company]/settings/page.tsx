import { asc, eq } from "drizzle-orm";
import { addMemberAction, connectChannelAction, removeMemberAction, retryWebhookAction, saveWorkspaceAction } from "@/app/actions";
import { ActionForm, ConfirmButton } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { PlaceFields } from "@/components/place-fields";
import { db } from "@/db";
import { channels } from "@/db/schema";
import { requireManager, teamOf } from "@/server/auth";
import { webhookUrl } from "@/server/channels";

export const metadata = { title: "الإعدادات" };

const ROLES = { admin: "مدير", agent: "موظف مبيعات" };
const QUALITY: Record<string, string> = { GREEN: "عالية", YELLOW: "متوسطة", RED: "ضعيفة" };

export default async function SettingsPage() {
  const { workspace, user, role } = await requireManager();
  const [linked, team] = await Promise.all([
    db.select().from(channels).where(eq(channels.workspaceId, workspace.id)).orderBy(asc(channels.createdAt)),
    teamOf(workspace.id),
  ]);
  const hours = Array.from({ length: 24 }, (_, hour) => hour);
  const hourField = (name: string, label: string, value: number) => (
    <label className="block"><span className="label">{label}</span>
      <select className="field" name={name} defaultValue={value}>{hours.map((hour) => <option key={hour} value={hour}>{hour}:00</option>)}</select>
    </label>
  );

  return (
    <>
      <PageHead title="الإعدادات" />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <section className="panel xl:col-span-2">
          <h2>أرقام واتساب</h2>
          <ul className="my-4 divide-y divide-line">
            {linked.map((channel) => (
              <li key={channel.id} className="py-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p><b>{channel.verifiedName}</b> <bdi dir="ltr">{channel.displayPhone}</bdi></p>
                  <p className="text-muted">
                    الجودة: {QUALITY[channel.qualityRating ?? ""] ?? "لسه مش متحددة"}، الحد اليومي: {channel.dailyLimit?.toLocaleString("en") ?? "بلا حد"}
                  </p>
                </div>
                {channel.lastError && <p className="mt-2 text-brick">{channel.lastError}</p>}
                <p className="mt-2">{channel.webhookOk ? "استقبال الرسايل وحالاتها شغال." : "استقبال الرسايل وحالاتها مش شغال، فالردود والتقارير مش هتظهر."}</p>
                <details className="mt-2" open={!channel.webhookOk}>
                  <summary className="link w-fit">بيانات الاستقبال (Webhook)</summary>
                  <dl className="mt-3 space-y-2 rounded-lg bg-canvas p-4">
                    <dt className="text-muted">Callback URL</dt><dd dir="ltr" className="select-all break-all text-start">{webhookUrl(channel.id)}</dd>
                    <dt className="text-muted">Verify token</dt><dd dir="ltr" className="select-all break-all text-start">{channel.verifyToken}</dd>
                  </dl>
                  <p className="hint">حطهم في تطبيق ميتا من WhatsApp ثم Configuration، وفعّل الحقول: messages وmessage_template_status_update وbusiness_capability_update وuser_preferences.</p>
                  <ActionForm action={retryWebhookAction} submit="جرب الاتصال تاني" buttonClass="btn btn-quiet" className="mt-3"><input type="hidden" name="id" value={channel.id} /></ActionForm>
                </details>
              </li>
            ))}
          </ul>
          <details open={linked.length === 0}>
            <summary className="link w-fit text-sm">{linked.length ? "ربط رقم تاني أو تحديث المفتاح" : "ربط رقم من ميتا"}</summary>
            <div className="mt-4 grid gap-6 lg:grid-cols-[3fr_2fr]">
              <ActionForm action={connectChannelAction} submit="ربط الرقم وسحب القوالب" pendingText="بنتصل بميتا...">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label><span className="label">معرّف حساب واتساب للأعمال (WABA ID)</span><input className="field" name="wabaId" inputMode="numeric" dir="ltr" required /></label>
                  <label><span className="label">معرّف الرقم (Phone number ID)</span><input className="field" name="phoneNumberId" inputMode="numeric" dir="ltr" required /></label>
                  <label><span className="label">مفتاح الوصول الدائم (Access token)</span><input className="field" name="accessToken" type="password" autoComplete="off" dir="ltr" required /></label>
                  <label><span className="label">سر التطبيق (App secret)</span><input className="field" name="appSecret" type="password" autoComplete="off" dir="ltr" required /></label>
                </div>
              </ActionForm>
              <ol className="list-decimal space-y-1 ps-5 text-sm leading-7">
                <li>المعرّفين من <a className="link" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">تطبيقك عند ميتا</a>: WhatsApp ثم API Setup.</li>
                <li>سر التطبيق من App settings ثم Basic.</li>
                <li>المفتاح الدائم من Business settings ثم System users، بصلاحيتي whatsapp_business_messaging وwhatsapp_business_management.</li>
                <li>المفتاح المؤقت بيقف بعد 24 ساعة، فاستخدمه للتجربة بس.</li>
              </ol>
            </div>
          </details>
        </section>

        <section className="panel">
          <h2 className="mb-4">بيانات الشركة والإرسال</h2>
          <ActionForm action={saveWorkspaceAction} submit="حفظ الإعدادات">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="sm:col-span-2"><span className="label">اسم الشركة</span><input className="field" name="name" defaultValue={workspace.name} required /></label>
              <PlaceFields timezone={workspace.timezone} country={workspace.defaultCountry} />
              {hourField("sendFromHour", "الرسايل التسويقية من", workspace.sendFromHour)}
              {hourField("sendToHour", "لحد", workspace.sendToHour)}
              <label><span className="label">سعر الرسالة التسويقية بالدولار</span><input className="field" name="marketingPrice" type="number" step="0.0001" min="0" dir="ltr" defaultValue={workspace.marketingPrice ?? ""} /></label>
              <label><span className="label">سعر الرسالة الخدمية بالدولار</span><input className="field" name="utilityPrice" type="number" step="0.0001" min="0" dir="ltr" defaultValue={workspace.utilityPrice ?? ""} /></label>
            </div>
            <p className="hint">خد السعر من <a className="link" href="https://business.whatsapp.com/products/platform-pricing#rates" target="_blank" rel="noreferrer">جدول أسعار ميتا</a> لدولة عملاءك. بنستخدمه في تقدير تكلفة الحملة بس.</p>
          </ActionForm>
        </section>

        <section className="panel">
            <h2>فريق الشركة</h2>
            <ul className="my-3 divide-y divide-line text-sm">
              {team.map((member) => (
                <li key={member.id} className="flex items-center justify-between gap-3 py-3">
                  <div><p className="font-medium">{member.name}</p><p className="text-xs text-muted">{member.owner ? "مالك" : ROLES[member.role!]}، <bdi>{member.email}</bdi></p></div>
                  {member.id !== user.id && !member.owner && (role === "owner" || member.role === "agent") && (
                    <form action={removeMemberAction}><input type="hidden" name="id" value={member.id} />
                      <ConfirmButton className="link min-h-8" message={`${member.name} مش هيقدر يدخل على ${workspace.name}، ومحادثاته هترجع من غير مسؤول.`}>شيل من الشركة</ConfirmButton>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            <details>
              <summary className="link w-fit text-sm">إضافة عضو</summary>
              <ActionForm action={addMemberAction} submit="إضافة العضو" className="mt-4 space-y-4" resetOnOk>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label><span className="label">الاسم</span><input className="field" name="name" required /></label>
                  <label><span className="label">الإيميل</span><input className="field" name="email" type="email" dir="ltr" autoComplete="off" required /></label>
                  <label><span className="label">كلمة سر مبدئية</span><input className="field" name="password" type="password" dir="ltr" autoComplete="new-password" minLength={10} required /></label>
                  <label><span className="label">الصلاحية</span>
                    <select className="field" name="role" defaultValue="agent"><option value="agent">موظف مبيعات</option>{role === "owner" && <option value="admin">مدير</option>}</select>
                  </label>
                </div>
                <p className="hint">العضو هيشوف الشركة دي بس. موظف المبيعات للمحادثات وجهات الاتصال، والمدير لكل حاجة فيها.</p>
              </ActionForm>
            </details>
        </section>
      </div>
    </>
  );
}
