"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import type { FormState } from "@/app/actions";

type Props = {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  pendingText?: string;
  className?: string;
  buttonClass?: string;
  resetOnOk?: boolean;
  children?: React.ReactNode;
};

/** فورم بيعرض نتيجة العملية وبيحافظ على اللي اتكتب لو حصل خطأ */
export function ActionForm({ action, submit, pendingText, className, buttonClass = "btn btn-main", resetOnOk, children }: Props) {
  const [state, run, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnOk && state?.ok !== undefined) form.current?.reset();
  }, [state, resetOnOk]);
  return (
    <form
      ref={form}
      className={className ?? "space-y-4"}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => run(data));
      }}
    >
      {children}
      <div>
        <button className={buttonClass} disabled={pending}>
          {pending ? (pendingText ?? "ثواني...") : submit}
        </button>
        <Notice state={state} />
      </div>
    </form>
  );
}

export function Notice({ state }: { state: FormState }) {
  if (state?.error)
    return (
      <p role="alert" className="mt-3 rounded-lg bg-brick-soft px-3 py-2 text-sm text-brick">
        {state.error}
      </p>
    );
  if (state?.ok)
    return (
      <p role="status" className="mt-3 rounded-lg bg-leaf-soft px-3 py-2 text-sm text-leaf">
        {state.ok}
      </p>
    );
  return null;
}

/** زرار لعملية ما ينفعش الرجوع فيها */
export function ConfirmButton({ message, className, children }: { message: string; className: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={className} onClick={() => dialog.current?.showModal()}>
        {children}
      </button>
      <dialog ref={dialog} className="m-auto max-w-sm rounded-xl p-6 text-ink backdrop:bg-petrol-deep/50">
        <p className="leading-7">{message}</p>
        <div className="mt-5 flex gap-2">
          <button className="btn btn-risk" onClick={() => dialog.current?.close()}>
            {children}
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => dialog.current?.close()}>
            رجوع
          </button>
        </div>
      </dialog>
    </>
  );
}
