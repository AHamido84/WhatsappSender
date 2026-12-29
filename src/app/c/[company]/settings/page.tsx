import { asc, eq } from "drizzle-orm";
import { activateChannelAction, addMemberAction, importFromPhoneAction, removeMemberAction, retryWebhookAction, saveWorkspaceAction } from "@/app/actions";
import { FacebookConnect } from "@/components/facebook-connect";
import { ActionForm, ConfirmButton } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { PlaceFields } from "@/components/place-fields";
import { TokenConnect } from "@/components/token-connect";
import { db } from "@/db";
import { channels } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { requireManager, teamOf } from "@/server/auth";
import { webhookUrl } from "@/server/channels";
import { graphVersion } from "@/server/meta";
import { getMetaApp } from "@/server/meta-app";

export const metadata = { title: "الإعدادات" };

const ROLES = { admin: "مدير", agent: "موظف مبيعات" };
const QUALITY: Record<string, string> = { GREEN: "عالية", YELLOW: "متوسطة", RED: "ضعيفة" };

export default async function SettingsPage() {
  const { workspace, user, role } = await requireManager();
  const [linked, team, app] = await Promise.all([
    db.select().from(channels).where(eq(channels.workspaceId, workspace.id)).orderBy(asc(channels.createdAt)),
    teamOf(workspace.id),
    getMetaApp(),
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
                {channel.needsRegister && (
                  <ActionForm action={activateChannelAction} submit="تفعيل الرقم" pendingText="بنفعّل الرقم..." className="mt-3 space-y-3 rounded-lg bg-canvas p-4">
                    <input type="hidden" name="id" value={channel.id} />
                    <p>الرقم لازم يتفعّل قبل ما يبعت أي رسالة.</p>
                    <label className="block max-w-xs"><span className="label">رمز التحقق بخطوتين، لو الرقم عليه رمز</span><input className="field" name="pin" inputMode="numeric" maxLength={6} dir="ltr" autoComplete="off" /></label>
                  </ActionForm>
                )}
                {channel.onPhoneApp && <p className="mt-2">شغال على الموبايل والبرنامج مع بعض. افتح تطبيق واتساب للأعمال على الموبايل بانتظام علشان الربط يفضل شغال.</p>}
                {channel.onPhoneApp && channel.phoneImports.length < 2 && (
                  <ActionForm action={importFromPhoneAction} submit="سحب جهات الاتصال والمحادثات من الموبايل" buttonClass="btn btn-quiet" className="mt-3">
                    <input type="hidden" name="id" value={channel.id} />
                    <p className="hint">متاح خلال 24 ساعة من الربط بس.</p>
                  </ActionForm>
                )}
                {channel.tokenExpiresAt && <p className="mt-2">مفتاح الربط صالح لحد {channel.tokenExpiresAt.toLocaleDateString("ar-EG-u-nu-latn", { dateStyle: "long", timeZone: workspace.timezone })}. جدد الربط قبلها.</p>}
                <p className="mt-2">{channel.webhookOk ? "استقبال الرسايل وحالاتها شغال." : "استقبال الرسايل وحالاتها مش شغال، فالردود والتقارير مش هتظهر."}</p>
                {channel.pinEnc && (
                  <details className="mt-2">
                    <summary className="link w-fit">رمز التحقق بخطوتين للرقم</summary>
                    <p className="mt-2"><bdi dir="ltr" className="select-all font-medium">{decrypt(channel.pinEnc)}</bdi>. هتحتاجه لو نقلت الرقم لبرنامج تاني.</p>
                  </details>
                )}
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
            <summary className="link w-fit text-sm">{linked.length ? "ربط رقم تاني أو تجديد المفتاح" : "ربط رقم من ميتا"}</summary>
            <div className="mt-4 grid gap-6 lg:grid-cols-2">
              <TokenConnect />
              <div className="text-sm leading-7">
                <h3 className="mb-1 font-medium">تجيبهم منين</h3>
                <ol className="list-decimal space-y-2 ps-5">
                  <li>افتح <a className="link" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">تطبيقاتك عند ميتا</a> وادخل على التطبيق اللي عليه واتساب. لو مفيش، اعمل تطبيق باستخدام «Connect with customers through WhatsApp» على نفس حساب الأعمال اللي عليه الرقم.</li>
                  <li>من App settings ثم Basic انسخ App secret.</li>
                  <li>من <a className="link" href="https://business.facebook.com/settings/system-users" target="_blank" rel="noreferrer">System users</a> ضيف مستخدم Admin، ومن Assign assets اديله التطبيق وWhatsApp account وMessaging account بتحكم كامل.</li>
                  <li>دوس Generate token، واختار التطبيق ومدة Never، وعلّم على whatsapp_business_management وwhatsapp_business_messaging، وانسخ المفتاح.</li>
                </ol>
                <p className="mt-3">الرقم مش هيتسجل من جديد، وواتساب على الموبايل هيفضل شغال زي ما هو.</p>
              </div>
            </div>
          </details>
          {app && (
            <details className="mt-4">
              <summary className="link w-fit text-sm">الربط بتسجيل الدخول بفيسبوك</summary>
              <div className="mt-4"><FacebookConnect appId={app.appId} configId={app.configId} version={graphVersion()} /></div>
            </details>
          )}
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
