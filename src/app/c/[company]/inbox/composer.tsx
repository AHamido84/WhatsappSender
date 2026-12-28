"use client";

import { Link } from "@/components/link";
import { startTransition, useActionState, useState } from "react";
import { replyAction, updateConversationAction, type FormState } from "@/app/actions";
import { Notice } from "@/components/form";

type Props = {
  id: string;
  windowOpen: boolean;
  windowText: string;
  ready: { id: string; title: string; body: string }[];
  templateHref: string | null;
};

export function Composer({ id, windowOpen, windowText, ready, templateHref }: Props) {
  const [body, setBody] = useState("");
  const [note, setNote] = useState(!windowOpen);
  const [state, run, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const result = await replyAction(previous, form);
    if (!result?.error) setBody("");
    return result;
  }, null);
  const canSend = note || windowOpen;
  const submit = () => {
    if (!body.trim() || pending || !canSend) return;
    const form = new FormData();
    form.set("id", id);
    form.set("body", body);
    form.set("mode", note ? "note" : "reply");
    startTransition(() => run(form));
  };
  return (
    <form
      className="border-t border-line p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <label className="flex min-h-8 items-center gap-1.5"><input type="radio" className="accent-petrol" checked={!note} onChange={() => setNote(false)} />رد على العميل</label>
        <label className="flex min-h-8 items-center gap-1.5"><input type="radio" className="accent-petrol" checked={note} onChange={() => setNote(true)} />ملاحظة للفريق</label>
        {!note && <span className="ms-auto text-muted">{windowText}</span>}
      </div>
      {!note && !windowOpen ? (
        <p className="rounded-lg bg-mango-soft p-3 text-sm leading-6">
          عدى 24 ساعة على آخر رسالة من العميل، وميتا بتسمح بقالب معتمد بس. {templateHref ? <Link href={templateHref} className="link">ابعت له قالب</Link> : "اطلب من المدير يبعت له قالب."}
        </p>
      ) : (
        <>
          {!note && ready.length > 0 && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto">
              {ready.map((item) => (
                <button key={item.id} type="button" className="chip min-h-8 shrink-0 hover:bg-petrol hover:text-white" onClick={() => setBody((text) => (text ? `${text}\n${item.body}` : item.body))}>{item.title}</button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              className="field max-h-40 min-h-12 flex-1 resize-none field-sizing-content"
              aria-label={note ? "نص الملاحظة" : "نص الرد"}
              placeholder={note ? "ملاحظة يشوفها الفريق بس" : "اكتب ردك. Enter للإرسال، وShift مع Enter لسطر جديد"}
              value={body}
              maxLength={4096}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
            <button className="btn btn-main min-h-12" disabled={pending || !body.trim()}>{note ? "حفظ" : "إرسال"}</button>
          </div>
        </>
      )}
      <Notice state={state} />
    </form>
  );
}

export function Assign({ id, assignedTo, team }: { id: string; assignedTo: string; team: { id: string; name: string }[] }) {
  return (
    <select
      className="field w-40"
      aria-label="المسؤول عن المحادثة"
      value={assignedTo}
      onChange={(event) => {
        const form = new FormData();
        form.set("id", id);
        form.set("assignedTo", event.target.value);
        startTransition(() => updateConversationAction(form));
      }}
    >
      <option value="">من غير مسؤول</option>
      {team.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
    </select>
  );
}
