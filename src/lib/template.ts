import type { TemplateComponent, VariableMap, VariableValue } from "./types";

export type TemplateField = {
  key: string;
  label: string;
  kind: "text" | "media";
  example: string;
  maxLength?: number;
};

export type ContactData = {
  name: string;
  phone: string | null;
  company: string;
  attrs: Record<string, string>;
};

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const MEDIA: Record<string, string> = { IMAGE: "رابط الصورة", VIDEO: "رابط الفيديو", DOCUMENT: "رابط الملف" };
const PLAIN_BUTTONS = new Set(["QUICK_REPLY", "URL", "PHONE_NUMBER", "COPY_CODE", "VOICE_CALL"]);

const upper = (value: string | undefined) => (value ?? "").toUpperCase();
const placeholders = (text = "") => [...new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1]!))];

function exampleFor(component: TemplateComponent, name: string, index: number): string {
  const example = component.example ?? {};
  const prefix = upper(component.type) === "HEADER" ? "header_text" : "body_text";
  const named = example[`${prefix}_named_params`];
  if (Array.isArray(named)) {
    const hit = named.find((item) => item?.param_name === name);
    if (hit) return String(hit.example ?? "");
  }
  const positional = example[prefix];
  if (Array.isArray(positional)) {
    const row = Array.isArray(positional[0]) ? positional[0] : positional;
    return String(row[index] ?? "");
  }
  return "";
}

/** الخانات المطلوبة من المستخدم، أو سبب إن القالب مش مدعوم */
export function inspectTemplate(category: string, components: TemplateComponent[]) {
  const fields: TemplateField[] = [];
  let unsupported: string | null = upper(category) === "AUTHENTICATION" ? "قوالب أكواد التحقق مش للحملات" : null;

  for (const component of components) {
    const type = upper(component.type);
    if (type === "HEADER") {
      const format = upper(component.format) || "TEXT";
      if (format === "TEXT") {
        placeholders(component.text).forEach((name, index) =>
          fields.push({
            key: `header:${name}`,
            label: `العنوان {{${name}}}`,
            kind: "text",
            example: exampleFor(component, name, index),
          }),
        );
      } else if (MEDIA[format]) {
        fields.push({ key: "header:media", label: MEDIA[format], kind: "media", example: "" });
      } else unsupported ??= `عنوان من نوع ${format} لسه مش مدعوم`;
    } else if (type === "BODY") {
      placeholders(component.text).forEach((name, index) =>
        fields.push({
          key: `body:${name}`,
          label: `النص {{${name}}}`,
          kind: "text",
          example: exampleFor(component, name, index),
        }),
      );
    } else if (type === "BUTTONS") {
      component.buttons?.forEach((button, index) => {
        const kind = upper(button.type);
        if (!PLAIN_BUTTONS.has(kind)) unsupported ??= `زرار من نوع ${kind} لسه مش مدعوم`;
        const example = Array.isArray(button.example) ? (button.example[0] ?? "") : (button.example ?? "");
        if (kind === "URL" && placeholders(button.url).length)
          fields.push({ key: `button:${index}`, label: `نهاية رابط زرار «${button.text}»`, kind: "text", example });
        if (kind === "COPY_CODE")
          fields.push({ key: `button:${index}`, label: "كود الخصم", kind: "text", example, maxLength: 20 });
      });
    } else if (type !== "FOOTER") unsupported ??= `مكوّن ${type} لسه مش مدعوم`;
  }
  return { fields, unsupported };
}

/** ميتا بترفض السطور الجديدة وأكتر من 4 مسافات جوه الخانة */
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

export function resolveValue(value: VariableValue | undefined, contact: ContactData): string {
  if (!value) return "";
  const raw =
    value.source === "text"
      ? value.value
      : value.source === "attr"
        ? (contact.attrs[value.value] ?? "")
        : (contact[value.source] ?? "");
  return clean(raw) || clean(value.fallback);
}

export function missingFields(fields: TemplateField[], variables: VariableMap, contact: ContactData) {
  return fields.filter((field) => resolveValue(variables[field.key], contact) === "");
}

/** أخطاء إعداد الخانات قبل حفظ الحملة */
export function variableProblems(fields: TemplateField[], variables: VariableMap): string[] {
  return fields.flatMap((field) => {
    const value = variables[field.key];
    if (!value) return [`املأ خانة ${field.label}`];
    const constant = value.source === "text" ? value.value : value.fallback;
    if (!clean(constant))
      return [value.source === "text" ? `املأ خانة ${field.label}` : `اكتب قيمة بديلة لخانة ${field.label}`];
    if (value.source === "attr" && !clean(value.value)) return [`اختار الحقل الإضافي لخانة ${field.label}`];
    if (field.kind === "media" && !/^https:\/\/\S+$/.test(value.value.trim()))
      return [`${field.label} لازم يبدأ بـ https://`];
    if (field.maxLength && clean(constant).length > field.maxLength)
      return [`${field.label} أقصى طول ليه ${field.maxLength} حرف`];
    return [];
  });
}

type SendParameter = Record<string, unknown>;
export type SendComponent = { type: string; sub_type?: string; index?: string; parameters: SendParameter[] };

export function buildSendComponents(
  components: TemplateComponent[],
  variables: VariableMap,
  contact: ContactData,
): SendComponent[] {
  const result: SendComponent[] = [];
  const textParameters = (prefix: string, text: string | undefined): SendParameter[] =>
    placeholders(text)
      .sort((a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : 0))
      .map((name) => ({
        type: "text",
        ...(/^\d+$/.test(name) ? {} : { parameter_name: name }),
        text: resolveValue(variables[`${prefix}:${name}`], contact),
      }));

  for (const component of components) {
    const type = upper(component.type);
    if (type === "HEADER") {
      const format = upper(component.format) || "TEXT";
      if (MEDIA[format]) {
        const kind = format.toLowerCase();
        const link = resolveValue(variables["header:media"], contact);
        result.push({ type: "header", parameters: [{ type: kind, [kind]: { link } }] });
      } else {
        const parameters = textParameters("header", component.text);
        if (parameters.length) result.push({ type: "header", parameters });
      }
    } else if (type === "BODY") {
      const parameters = textParameters("body", component.text);
      if (parameters.length) result.push({ type: "body", parameters });
    } else if (type === "BUTTONS") {
      component.buttons?.forEach((button, index) => {
        const value = resolveValue(variables[`button:${index}`], contact);
        const kind = upper(button.type);
        if (kind === "URL" && placeholders(button.url).length)
          result.push({
            type: "button",
            sub_type: "url",
            index: String(index),
            parameters: [{ type: "text", text: value }],
          });
        if (kind === "COPY_CODE")
          result.push({
            type: "button",
            sub_type: "copy_code",
            index: String(index),
            parameters: [{ type: "coupon_code", coupon_code: value }],
          });
      });
    }
  }
  return result;
}

export type RenderedTemplate = {
  header: { format: string; text: string } | null;
  body: string;
  footer: string;
  buttons: { type: string; text: string }[];
};

/** نص الرسالة النهائي. الخانة الناقصة بتفضل ظاهرة بشكلها الأصلي */
export function renderTemplate(
  components: TemplateComponent[],
  value: (key: string) => string = () => "",
): RenderedTemplate {
  const fill = (prefix: string, text = "") =>
    text.replace(PLACEHOLDER, (original, name: string) => value(`${prefix}:${name}`) || original);
  const rendered: RenderedTemplate = { header: null, body: "", footer: "", buttons: [] };
  for (const component of components) {
    const type = upper(component.type);
    if (type === "HEADER")
      rendered.header = { format: upper(component.format) || "TEXT", text: fill("header", component.text) };
    if (type === "BODY") rendered.body = fill("body", component.text);
    if (type === "FOOTER") rendered.footer = component.text ?? "";
    if (type === "BUTTONS")
      rendered.buttons = (component.buttons ?? []).map((button) => ({
        type: upper(button.type),
        text: button.text ?? "نسخ الكود",
      }));
  }
  return rendered;
}
