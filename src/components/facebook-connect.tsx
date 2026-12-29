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
type Session = { wabaId?: string; phoneNumberId?: string };

const sdk = () => (window as unknown as { FB?: FacebookSdk }).FB;
/** رسالة البيانات ممكن توصل بعد الكود بلحظة */
const SESSION_WAIT_MS = 1_500;

/** شاشة ميتا الرسمية: العميل بيدخل بحسابه ويختار حساب واتساب والرقم، والباقي بيتسحب لوحده */
export function FacebookConnect({ appId, configId, version }: { appId: string; configId: string; version: string }) {
  const [state, run, pending] = useActionState(facebookSignupAction, null);
  const [sdkState, setSdkState] = useState<"loading" | "ready" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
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
      else if (data.error_message) setProblem(`فيسبوك وقف الربط: ${String(data.error_message)}`);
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
          startTransition(() => run({ code, ...session.current }));
        };
        send();
      },
      {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { version: "v5", features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] },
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
        <button type="button" className="btn btn-main" disabled={busy || sdkState !== "ready"} onClick={start}>
          {pending ? "بنسحب الرقم والقوالب..." : open ? "كمّل في شاشة فيسبوك..." : "تسجيل الدخول بفيسبوك"}
        </button>
      )}
      <p className="hint">ادخل بحساب فيسبوك اللي بيدير الشركة دي، واختار حساب واتساب والرقم. المفتاح والقوالب واستقبال الرسايل بيتجهزوا لوحدهم.</p>
      {sdkState === "failed" && <Notice state={{ error: "شاشة فيسبوك ما فتحتش. اقفل مانع الإعلانات للموقع ده وحدّث الصفحة" }} />}
      <Notice state={problem ? { error: problem } : busy ? null : state} />
    </div>
  );
}
