"use client";

import { startTransition, useActionState } from "react";
import { linkNumberAction } from "@/app/actions";
import type { NextStep } from "@/server/link-number";
import { Notice } from "./form";

/** اختيار الرقم لو الحساب عليه أكتر من واحد، أو الموافقة على نقل استقبال الرسايل من برنامج تاني */
export function LinkNextStep({ next, run }: { next: NextStep; run: (input: object) => void }) {
  const only = next.receiver ? next.phones[0]! : null;
  return (
    <form
      className="space-y-3 rounded-lg bg-canvas p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const phoneNumberId = only?.id ?? String(new FormData(event.currentTarget).get("phone"));
        startTransition(() => run({ sealed: next.sealed, phoneNumberId, takeOver: Boolean(only) }));
      }}
    >
      {only ? (
        <div className="max-w-prose space-y-2 text-sm leading-7">
          <p>رسايل <b><bdi>{only.label}</bdi></b> بتوصل دلوقتي على <bdi dir="ltr" className="font-medium">{next.receiver}</bdi>. لو كملت، الردود وحالات الإرسال هتيجي هنا بداله. الإرسال من البرنامج التاني وواتساب على الموبايل هيفضلوا شغالين.</p>
          <p>لو عايز الاتنين يستقبلوا، اعمل تطبيق تاني عند ميتا على نفس حساب الأعمال، واربط هنا بمفتاحه.</p>
        </div>
      ) : (
        <label className="block max-w-md">
          <span className="label">المفتاح شايف أكتر من رقم. اختار رقم الشركة دي</span>
          <select className="field" name="phone">
            {next.phones.map((phone) => <option key={phone.id} value={phone.id}>{phone.label}</option>)}
          </select>
        </label>
      )}
      <button className="btn btn-main">{only ? "انقل الاستقبال هنا واربط الرقم" : "ربط الرقم"}</button>
    </form>
  );
}

/** المفتاح وسر التطبيق بس، والبرنامج بيجيب الحساب والرقم والقوالب من ميتا */
export function TokenConnect() {
  const [state, run, pending] = useActionState(linkNumberAction, null);
  if (state?.next && !pending) return <LinkNextStep next={state.next} run={run} />;
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const input = Object.fromEntries(new FormData(event.currentTarget));
        startTransition(() => run(input));
      }}
    >
      <label className="block"><span className="label">المفتاح (Access token)</span><input className="field" name="token" type="password" autoComplete="off" dir="ltr" required /></label>
      <label className="block"><span className="label">سر التطبيق (App secret)</span><input className="field" name="appSecret" type="password" autoComplete="off" dir="ltr" required /></label>
      <details>
        <summary className="link w-fit text-sm">البرنامج ما لقاش الرقم؟ اكتب المعرّفات</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <label><span className="label">Messaging account ID (WABA ID)</span><input className="field" name="wabaId" inputMode="numeric" pattern="\d{5,25}" dir="ltr" /></label>
          <label><span className="label">Phone number ID</span><input className="field" name="phoneNumberId" inputMode="numeric" pattern="\d{5,25}" dir="ltr" /></label>
        </div>
      </details>
      <button className="btn btn-main" disabled={pending}>{pending ? "بنسحب الرقم والقوالب..." : "ربط الرقم"}</button>
      <Notice state={pending ? null : state} />
    </form>
  );
}
