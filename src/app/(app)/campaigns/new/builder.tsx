"use client";

import { startTransition, useActionState, useEffect, useState } from "react";
import { createCampaignAction, previewAudienceAction, type FormState } from "@/app/actions";
import { Bubble } from "@/components/bubble";
import { Notice } from "@/components/form";
import { inspectTemplate, renderTemplate, resolveValue, type ContactData } from "@/lib/template";
import type { Audience, Outcome, TemplateComponent, VariableMap, VariableSource, VariableValue } from "@/lib/types";

type Props = {
  channels: { id: string; wabaId: string; displayPhone: string; verifiedName: string; dailyLimit: number | null }[];
  templates: { id: string; wabaId: string; name: string; language: string; category: string; components: TemplateComponent[] }[];
  tags: { id: string; name: string; count: number }[];
  attributes: { key: string; values: string[] }[];
  past: { id: string; name: string }[];
  contact: { id: string; name: string } | null;
  sample: ContactData;
  initialTemplate?: string;
  initialCampaign?: string;
  prices: { marketing: string | null; utility: string | null };
  timezone: string;
  hours: [number, number];
};

const OUTCOMES: Record<Outcome, string> = {
  read_no_reply: "قروا وما ردوش",
  not_read: "وصلتهم وما قروش",
  replied: "ردوا",
};

const EMPTY: VariableValue = { source: "text", value: "", fallback: "" };

export function CampaignBuilder(props: Props) {
  const { channels, tags, attributes, past, contact, sample, prices, hours } = props;
  const [state, submit, pending] = useActionState((_: FormState, input: unknown) => createCampaignAction(input), null);
  const [channelId, setChannelId] = useState(channels[0]!.id);
  const channel = channels.find((item) => item.id === channelId)!;
  const templates = props.templates.filter((item) => item.wabaId === channel.wabaId);
  const [templateId, setTemplateId] = useState(props.initialTemplate ?? templates[0]?.id ?? "");
  const template = templates.find((item) => item.id === templateId) ?? templates[0];
  const [name, setName] = useState(contact ? `رسالة إلى ${contact.name}` : "");
  const [variables, setVariables] = useState<VariableMap>({});
  const [mode, setMode] = useState<"all" | "tags" | "campaign">(props.initialCampaign ? "campaign" : tags.length ? "tags" : "all");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [excludeTagIds, setExcludeTagIds] = useState<string[]>([]);
  const [attr, setAttr] = useState({ key: "", value: "" });
  const [source, setSource] = useState({ campaignId: props.initialCampaign ?? past[0]?.id ?? "", outcome: "read_no_reply" as Outcome });
  const [later, setLater] = useState(false);
  const [startAt, setStartAt] = useState("");
  const [size, setSize] = useState<{ total: number; allowed: number } | null>(null);

  const attrFilter = attr.key && attr.value ? attr : null;
  const audience: Audience = contact
    ? { type: "contact", contactId: contact.id, excludeTagIds: [] }
    : mode === "campaign"
      ? { type: "campaign", ...source, excludeTagIds }
      : mode === "tags"
        ? { type: "tags", tagIds, attr: attrFilter, excludeTagIds }
        : { type: "all", attr: attrFilter, excludeTagIds };
  const audienceKey = JSON.stringify(audience);
  const category = template?.category ?? "MARKETING";

  useEffect(() => {
    let current = true;
    const timer = setTimeout(async () => {
      const result = await previewAudienceAction(JSON.parse(audienceKey), category);
      if (current) setSize(result);
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [audienceKey, category]);

  if (!template) return <p className="panel">الرقم ده مالوش قوالب معتمدة.</p>;

  const { fields } = inspectTemplate(template.category, template.components);
  const valueOf = (key: string) => variables[key] ?? EMPTY;
  const change = (key: string, patch: Partial<VariableValue>) =>
    setVariables((all) => ({ ...all, [key]: { ...(all[key] ?? EMPTY), ...patch } }));
  const preview = renderTemplate(template.components, (key) => resolveValue(valueOf(key), sample));
  const image = valueOf("header:media").value;
  const price = Number(category === "MARKETING" ? prices.marketing : prices.utility);
  const overLimit = size && channel.dailyLimit !== null && size.allowed > channel.dailyLimit;

  return (
    <form
      className="grid items-start gap-6 xl:grid-cols-[1fr_22rem]"
      onSubmit={(event) => {
        event.preventDefault();
        const used = Object.fromEntries(fields.map((field) => [field.key, valueOf(field.key)]));
        startTransition(() =>
          submit({ name, channelId, templateId: template.id, audience, variables: used, startAt: later ? startAt : "" }),
        );
      }}
    >
      <div className="space-y-6">
        <section className="panel space-y-4">
          <h2>الرسالة</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="sm:col-span-2">
              <span className="label">اسم الحملة</span>
              <input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="عرض نهاية السنة" required />
              <span className="hint block">للتقارير بس، والعميل مش بيشوفه.</span>
            </label>
            <label>
              <span className="label">الإرسال من رقم</span>
              <select className="field" value={channelId} onChange={(event) => setChannelId(event.target.value)}>
                {channels.map((item) => <option key={item.id} value={item.id}>{item.verifiedName} {`(\u2066${item.displayPhone}\u2069)`}</option>)}
              </select>
            </label>
            <label>
              <span className="label">القالب</span>
              <select className="field" value={template.id} onChange={(event) => { setTemplateId(event.target.value); setVariables({}); }}>
                {templates.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.language})</option>)}
              </select>
            </label>
          </div>
          {fields.map((field) => {
            const value = valueOf(field.key);
            const choice = value.source === "attr" ? `attr:${value.value}` : value.source;
            return (
              <fieldset key={field.key} className="rounded-lg bg-canvas p-4">
                <legend className="sr-only">{field.label}</legend>
                <p className="label">{field.label}{field.example && <span className="font-normal text-muted">، مثال: {field.example}</span>}</p>
                {field.kind === "media" ? (
                  <input className="field" dir="ltr" type="url" placeholder="https://" aria-label={field.label} value={value.value} onChange={(event) => change(field.key, { source: "text", value: event.target.value })} required />
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <select
                      className="field"
                      aria-label={`مصدر ${field.label}`}
                      value={choice}
                      onChange={(event) => {
                        const [kind, ...rest] = event.target.value.split(":");
                        change(field.key, { source: kind as VariableSource, value: rest.join(":") });
                      }}
                    >
                      <option value="text">نص ثابت لكل العملاء</option>
                      <option value="name">اسم العميل</option>
                      <option value="company">شركة العميل</option>
                      <option value="phone">رقم العميل</option>
                      {attributes.map(({ key }) => <option key={key} value={`attr:${key}`}>{key}</option>)}
                    </select>
                    {value.source === "text" ? (
                      <input className="field" aria-label="النص" maxLength={field.maxLength} value={value.value} onChange={(event) => change(field.key, { value: event.target.value })} required />
                    ) : (
                      <input className="field" aria-label="القيمة البديلة" placeholder="لو البيانات ناقصة، اكتب..." value={value.fallback} onChange={(event) => change(field.key, { fallback: event.target.value })} required />
                    )}
                  </div>
                )}
              </fieldset>
            );
          })}
        </section>

        {!contact && (
          <section className="panel space-y-5">
            <h2>العملاء</h2>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="طريقة الاختيار">
              {([["tags", "بالوسم"], ["all", "كل العملاء"], ["campaign", "من حملة سابقة"]] as const).map(([key, label]) => (
                <label key={key} className={`btn cursor-pointer ${mode === key ? "btn-main" : "btn-quiet"} has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-petrol`}>
                  <input type="radio" name="mode" className="sr-only" checked={mode === key} disabled={key === "campaign" && !past.length} onChange={() => setMode(key)} />
                  {label}
                </label>
              ))}
            </div>
            {mode === "tags" && (
              <div>
                <p className="label">ابعت لأي عميل عليه واحد من الوسوم دي</p>
                <TagPicker tags={tags} selected={tagIds} onChange={setTagIds} />
              </div>
            )}
            {mode === "campaign" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <label><span className="label">الحملة</span>
                  <select className="field" value={source.campaignId} onChange={(event) => setSource({ ...source, campaignId: event.target.value })}>
                    {past.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <label><span className="label">اللي</span>
                  <select className="field" value={source.outcome} onChange={(event) => setSource({ ...source, outcome: event.target.value as Outcome })}>
                    {Object.entries(OUTCOMES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
              </div>
            )}
            {mode !== "campaign" && attributes.length > 0 && (
              <div>
                <p className="label">وكمان لازم (اختياري)</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select className="field" aria-label="الحقل" value={attr.key} onChange={(event) => setAttr({ key: event.target.value, value: "" })}>
                    <option value="">من غير شرط</option>
                    {attributes.map(({ key }) => <option key={key} value={key}>{key}</option>)}
                  </select>
                  <input className="field" aria-label="القيمة" list="attr-values" disabled={!attr.key} value={attr.value} placeholder="يساوي..." onChange={(event) => setAttr({ ...attr, value: event.target.value })} />
                  <datalist id="attr-values">{attributes.find((item) => item.key === attr.key)?.values.map((value) => <option key={value} value={value} />)}</datalist>
                </div>
              </div>
            )}
            {tags.length > 0 && (
              <details open={excludeTagIds.length > 0 || undefined}>
                <summary className="link w-fit text-sm">استثني عملاء بوسم معين</summary>
                <div className="mt-3"><TagPicker tags={tags} selected={excludeTagIds} onChange={setExcludeTagIds} /></div>
              </details>
            )}
          </section>
        )}

        <section className="panel space-y-4">
          <h2>الميعاد</h2>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex min-h-10 items-center gap-2"><input type="radio" name="when" className="accent-petrol" checked={!later} onChange={() => setLater(false)} />دلوقتي</label>
            <label className="flex min-h-10 items-center gap-2"><input type="radio" name="when" className="accent-petrol" checked={later} onChange={() => setLater(true)} />في وقت محدد</label>
            {later && <input className="field w-auto" type="datetime-local" aria-label="وقت الإرسال" value={startAt} onChange={(event) => setStartAt(event.target.value)} required />}
          </div>
          {category === "MARKETING" && hours[0] !== hours[1] && (
            <p className="hint">الرسايل التسويقية بتتبعت من الساعة {hours[0]}:00 لحد {hours[1]}:00 بس، بتوقيت {props.timezone}.</p>
          )}
        </section>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-8">
        <section className="panel">
          <p className="mb-3 text-sm text-muted">زي ما {sample.name || "العميل"} هيشوفها</p>
          <Bubble message={preview} imageUrl={/^https:\/\/\S+$/.test(image) ? image : undefined} />
        </section>
        <section className="panel text-sm" aria-live="polite">
          <p className="font-display text-3xl font-semibold">{size ? size.allowed.toLocaleString("en") : "…"}</p>
          <p className="text-muted">عميل هتوصلهم الرسالة</p>
          {size && size.total > size.allowed && (
            <p className="mt-2 leading-6">
              {(size.total - size.allowed).toLocaleString("en")} في الشريحة مش هيتبعت لهم، {category === "MARKETING" ? "لأن موافقتهم على التسويق مش متسجلة أو وقفوا الرسايل" : "لأنهم وقفوا الرسايل"}.
            </p>
          )}
          {size && price > 0 && <p className="mt-2">التكلفة التقديرية: <b>${(price * size.allowed).toFixed(2)}</b></p>}
          {overLimit && (
            <p className="mt-2 rounded-lg bg-mango-soft p-3 leading-6">
              حد ميتا للرقم {channel.dailyLimit!.toLocaleString("en")} عميل كل 24 ساعة، فالحملة هتتقسم على أيام.
            </p>
          )}
          <button className="btn btn-main mt-4 w-full" disabled={pending || !size?.allowed}>
            {pending ? "ثواني..." : later ? "جدولة الحملة" : "إرسال الحملة"}
          </button>
          <Notice state={state} />
        </section>
      </aside>
    </form>
  );
}

function TagPicker({ tags, selected, onChange }: { tags: Props["tags"]; selected: string[]; onChange: (ids: string[]) => void }) {
  if (!tags.length) return <p className="text-sm text-muted">مفيش وسوم لسه. ضيفها من جهات الاتصال أو من المزامنة.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {tags.map((tag) => {
        const on = selected.includes(tag.id);
        return (
          <button
            key={tag.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((id) => id !== tag.id) : [...selected, tag.id])}
            className={`min-h-9 rounded-lg border px-3 text-sm ${on ? "border-petrol bg-petrol text-white" : "border-line bg-surface hover:bg-petrol-soft"}`}
          >
            {tag.name} <span className={on ? "text-white/75" : "text-muted"}>{tag.count.toLocaleString("en")}</span>
          </button>
        );
      })}
    </div>
  );
}
