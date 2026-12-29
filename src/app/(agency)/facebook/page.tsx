import { saveMetaAppAction } from "@/app/actions";
import { ActionForm } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { appWebhookToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { requireOwner } from "@/server/auth";
import { appWebhookUrl, getMetaApp } from "@/server/meta-app";

export const metadata = { title: "ربط فيسبوك" };

const Copy = ({ label, value }: { label: string; value: string }) => (
  <div><dt className="text-muted">{label}</dt><dd dir="ltr" className="select-all break-all text-start">{value}</dd></div>
);

export default async function FacebookPage() {
  await requireOwner();
  const app = await getMetaApp();
  return (
    <>
      <PageHead title="ربط فيسبوك" note="تطبيق ميتا واحد لوكالتك، بيتجهز مرة واحدة. بعده كل شركة بتربط رقمها بزرار تسجيل الدخول بفيسبوك." />
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel text-sm leading-7">
          <h2 className="mb-3">التجهيز عند ميتا</h2>
          <ol className="list-decimal space-y-4 ps-5">
            <li>من <a className="link" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">تطبيقات ميتا</a> اعمل تطبيق على حساب الأعمال بتاع وكالتك، واختار استخدام WhatsApp، وضيف له Facebook Login for Business.</li>
            <li>
              من Facebook Login for Business ثم Settings فعّل: Client OAuth login، وWeb OAuth login، وEnforce HTTPS، وEmbedded Browser OAuth Login، وStrict Mode، وLogin with the JavaScript SDK. وحط الرابط ده في Allowed Domains وفي Valid OAuth Redirect URIs:
              <dl className="mt-2 rounded-lg bg-canvas p-4"><Copy label="رابط الموقع" value={`${appUrl()}/`} /></dl>
            </li>
            <li>من Facebook Login for Business ثم Configurations اعمل Configuration من نوع WhatsApp Embedded Signup، بصلاحيتي whatsapp_business_management وwhatsapp_business_messaging. لو ظهر لك اختيار لمدة المفتاح اختار Never، علشان الشركات ما تسجلش الدخول تاني كل 60 يوم. انسخ الـ Configuration ID.</li>
            <li>من App settings ثم Basic انسخ App ID وApp secret. حطهم مع الـ Configuration ID في الفورم واحفظ.</li>
            <li>
              من WhatsApp ثم Configuration حط بيانات الاستقبال دي، وفعّل الحقول messages وmessage_template_status_update وbusiness_capability_update وuser_preferences وaccount_update وhistory وsmb_app_state_sync وsmb_message_echoes:
              <dl className="mt-2 space-y-2 rounded-lg bg-canvas p-4"><Copy label="Callback URL" value={appWebhookUrl()} /><Copy label="Verify token" value={appWebhookToken()} /></dl>
            </li>
          </ol>
          <h3 className="mb-1 mt-6 font-medium">قبل ما عملاءك يسجلوا الدخول</h3>
          <p>ميتا لازم توافق على تطبيق الوكالة الأول، زي ما وافقت على Make وغيره: توثيق نشاط الوكالة، وبعده App Review لصلاحيتي whatsapp_business_management وwhatsapp_business_messaging. الخطوات في <a className="link" href="https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers" target="_blank" rel="noreferrer">صفحة Tech Provider</a>.</p>
          <p className="mt-2">قبل الموافقة، جرب الربط العادي (Regular) بحساب فيسبوك ليه دور Admin أو Developer في التطبيق. الـ Coexistence غالبًا هيرفض لحد ما الموافقة تطلع.</p>
          <p className="mt-2">الرقم اللي اتضاف من صفحة المطورين عند ميتا ما بيظهرش في شاشة فيسبوك، واربطه يدوي من إعدادات الشركة.</p>
        </section>
        <section className="panel">
          <h2 className="mb-4">بيانات التطبيق</h2>
          {app && <p className="mb-4 text-sm">المربوط دلوقتي: <b>{app.name}</b></p>}
          <ActionForm action={saveMetaAppAction} submit="حفظ بيانات التطبيق" pendingText="بنتأكد من ميتا...">
            <label className="block"><span className="label">App ID</span><input className="field" name="appId" inputMode="numeric" dir="ltr" autoComplete="off" defaultValue={app?.appId} required /></label>
            <label className="block"><span className="label">App secret</span><input className="field" name="appSecret" type="password" dir="ltr" autoComplete="off" required={!app} />{app && <span className="hint">سيبه فاضي علشان يفضل زي ما هو.</span>}</label>
            <label className="block"><span className="label">Configuration ID</span><input className="field" name="configId" inputMode="numeric" dir="ltr" autoComplete="off" defaultValue={app?.configId} required /></label>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
