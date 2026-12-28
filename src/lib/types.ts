export type TemplateButton = {
  type: string;
  text?: string;
  url?: string;
  phone_number?: string;
  example?: string | string[];
};

export type TemplateComponent = {
  type: string;
  format?: string;
  text?: string;
  buttons?: TemplateButton[];
  example?: Record<string, unknown>;
};

export type VariableSource = "name" | "phone" | "company" | "attr" | "text";

/** قيمة خانة واحدة في القالب */
export type VariableValue = {
  source: VariableSource;
  /** النص الثابت، أو اسم الحقل الإضافي لو المصدر attr */
  value: string;
  /** القيمة البديلة لو بيانات العميل ناقصة */
  fallback: string;
};

/** المفتاح زي body:1 أو body:first_name أو header:media أو button:0 */
export type VariableMap = Record<string, VariableValue>;

export type Outcome = "read_no_reply" | "not_read" | "replied";

/** حقل إضافي لازم يساوي قيمة معينة، زي المدينة = القاهرة */
export type AttrFilter = { key: string; value: string } | null;

export type Audience =
  | { type: "all"; attr: AttrFilter; excludeTagIds: string[] }
  | { type: "tags"; tagIds: string[]; attr: AttrFilter; excludeTagIds: string[] }
  | { type: "campaign"; campaignId: string; outcome: Outcome; excludeTagIds: string[] }
  | { type: "contact"; contactId: string; excludeTagIds: string[] };

export type SourceColumn = { id: string; title: string; type: string };

export type SyncMapping = {
  phone: string;
  name: string;
  company: string;
  /** قيم الأعمدة دي بتبقى وسوم على العميل */
  tags: string[];
  /** none: من غير موافقة، all: كل الصفوف موافقة، column: عمود فيه نعم أو لا */
  consent: "none" | "all" | "column";
  consentColumn: string;
  consentSource: string;
  /** إضافة عملاء البرنامج الجداد للمصدر */
  twoWay: boolean;
};
