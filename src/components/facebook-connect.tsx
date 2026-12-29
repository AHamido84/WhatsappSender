"use client";

import Script from "next/script";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { facebookSignupAction } from "@/app/actions";
import { Notice } from "./form";

type LoginResponse = { authResponse?: { code?: string } | null };
type FacebookSdk = {
  init(options: object): void;
  login(callback: (response: LoginResponse) => void, options: object): void;
};
type Mode = "regular" | "coexistence";
type Session = { wabaId?: string; phoneNumberId?: string };

const sdk = () => (window as unknown as { FB?: FacebookSdk }).FB;
/** رسالة البيانات ممكن توصل بعد الكود بلحظة */
const SESSION_WAIT_MS = 1_500;

const MODES: { value: Mode; title: string; note: string }[] = [
  { value: "coexistence", title: "Coexistence، الرقم يفضل على الموبايل", note: "للرقم اللي شغال على تطبيق واتساب للأعمال. هتعمل سكان لباركود من الموبايل، والاتنين يشتغلوا مع بعض." },
  { value: "regular", title: "Regular، الرقم على البرنامج بس", note: "لرقم جديد أو حساب واتساب API موجود عندك. ميتا هتبعت كود على الرقم الجديد." },
];

/** أكواد ميتا اللي سببها إن التطبيق لسه من غير موافقة، أو إن الرقم مش مناسب */
const PROBLEMS: Record<string, string> = {
  2655111: "ميتا لسه ما وافقتش على تطبيق الوكالة للنوع ده من الربط. كمّل App Review الأول",
  3441107: "ميتا لسه ما وافقتش على تطبيق الوكالة للنوع ده من الربط. كمّل App Review الأول",
  3441126: "ميتا لسه ما وافقتش على تطبيق الوكالة للنوع ده من الربط. كمّل App Review الأول",
  3441042: "ميتا مش متيحة Coexistence لأرقام الدولة دي. استخدم Regular برقم تاني",
  3441045: "الرقم محتاج استخدام أكتر على تطبيق واتساب للأعمال قبل ما ميتا تقبله",
  3441077: "الرقم محتاج استخدام أكتر على تطبيق واتساب للأعمال قبل ما ميتا تقبله",
  3441148: "الرقم مش على تطبيق واتساب للأعمال. انقله من واتساب العادي أو اختار Regular",
  4563015: "حدّث تطبيق واتساب للأعمال على الموبايل وجرب تاني",
};

/** شاشة ميتا الرسمية: العميل بيدخل بحسابه ويختار حساب واتساب والرقم، والباقي بيتسحب لوحده */
export function FacebookConnect({ appId, configId, version }: { appId: string; configId: string; version: string }) {
  const [state, run, pending] = useActionState(facebookSignupAction, null);
  const [sdkState, setSdkState] = useState<"loading" | "ready" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const [mode, setMode] = useState<Mode>("coexistence");
  const [importPhone, setImportPhone] = useState(true);
  const session = useRef<Session | null>(null);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      let host = "";
      try {
        host = new URL(event.origin).hostname;
      } catch {}
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let message: { type?: string; event?: string; data?: Record<string, unknown> };
      try {
        message = JSON.parse(event.data as string);
      } catch {
        return;
      }
      if (message?.type !== "WA_EMBEDDED_SIGNUP") return;
      const data = message.data ?? {};
      if (message.event?.startsWith("FINISH"))
        session.current = {
          wabaId: data.waba_id ? String(data.waba_id) : undefined,
          phoneNumberId: data.phone_number_id ? String(data.phone_number_id) : undefined,
        };
      else if (data.error_message || data.error_code)
        setProblem(PROBLEMS[String(data.error_code)] ?? `فيسبوك وقف الربط: ${String(data.error_message)}`);
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const start = () => {
    session.current = null;
    setProblem("");
    setOpen(true);
    sdk()!.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          setOpen(false);
          setProblem((current) => current || "الشاشة اتقفلت قبل ما الربط يكمل");
          return;
        }
        const since = Date.now();
        // الكود صالح 30 ثانية بس، فبنبعته على طول
        const send = () => {
          if (!session.current && Date.now() - since < SESSION_WAIT_MS) return void setTimeout(send, 100);
          setOpen(false);
          startTransition(() => run({ code, ...session.current, importPhone: mode === "coexistence" && importPhone }));
        };
        send();
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        // في v5 الـ Coexistence شغال لوحده، والعادي هو اللي بيقفله
        extras: { version: "v5", ...(mode === "regular" ? { features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] } : {}) },
      },
    );
  };

  const busy = open || pending;
  return (
    <div className="mb-5">
      <Script
        src="https://connect.facebook.net/ar_AR/sdk.js"
        crossOrigin="anonymous"
        onReady={() => {
          sdk()?.init({ appId, autoLogAppEvents: false, xfbml: false, version });
          setSdkState(sdk() ? "ready" : "failed");
        }}
        onError={() => setSdkState("failed")}
      />
      {state?.choose && !busy ? (
        <form
          className="space-y-3 rounded-lg bg-canvas p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const phoneNumberId = String(new FormData(event.currentTarget).get("phone"));
            startTransition(() => run({ sealed: state.choose!.sealed, phoneNumberId }));
          }}
        >
          <label className="block max-w-md">
            <span className="label">الحساب عليه أكتر من رقم. اختار رقم الشركة دي</span>
            <select className="field" name="phone">
              {state.choose.phones.map((phone) => <option key={phone.id} value={phone.id}>{phone.label}</option>)}
            </select>
          </label>
          <button className="btn btn-main">ربط الرقم</button>
        </form>
      ) : (
        <>
          <fieldset disabled={busy} className="mb-4 grid gap-3 md:grid-cols-2">
            <legend className="label">طريقة الربط</legend>
            {MODES.map((item) => (
              <label key={item.value} className={`flex cursor-pointer gap-3 rounded-lg border p-4 text-sm ${mode === item.value ? "border-petrol bg-petrol-soft" : "border-line"}`}>
                <input type="radio" name="mode" value={item.value} checked={mode === item.value} onChange={() => setMode(item.value)} className="mt-1" />
                <span><b className="font-medium">{item.title}</b><span className="mt-1 block leading-6 text-muted">{item.note}</span></span>
              </label>
            ))}
            {mode === "coexistence" && (
              <label className="flex items-start gap-3 text-sm md:col-span-2">
                <input type="checkbox" checked={importPhone} onChange={(event) => setImportPhone(event.target.checked)} className="mt-1" />
                <span>اسحب جهات الاتصال والمحادثات القديمة من الموبايل<span className="block text-muted">كل جهات الموبايل هتدخل بوسم «من الموبايل»، ومش هيوصلها تسويق غير بموافقتها.</span></span>
              </label>
            )}
          </fieldset>
          <button type="button" className="btn btn-main" disabled={busy || sdkState !== "ready"} onClick={start}>
            {pending ? "بنسحب الرقم والقوالب..." : open ? "كمّل في شاشة فيسبوك..." : "تسجيل الدخول بفيسبوك"}
          </button>
        </>
      )}
      <p className="hint">ادخل بحساب فيسبوك اللي بيدير الشركة دي، واختار حساب واتساب والرقم. المفتاح والقوالب واستقبال الرسايل بيتجهزوا لوحدهم.</p>
      {sdkState === "failed" && <Notice state={{ error: "شاشة فيسبوك ما فتحتش. اقفل مانع الإعلانات للموقع ده وحدّث الصفحة" }} />}
      <Notice state={problem ? { error: problem } : busy ? null : state} />
    </div>
  );
}
