import type { SendComponent } from "@/lib/template";
import type { TemplateComponent } from "@/lib/types";

const TIMEOUT_MS = 20_000;

export class MetaError extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly httpStatus: number,
    /** الطلب اتبعت ومش عارفين ميتا نفذته ولا لأ */
    readonly ambiguous = false,
  ) {
    super(message);
  }
}

export const graphVersion = () => process.env.META_GRAPH_VERSION || "v26.0";
const base = () => `${process.env.META_GRAPH_URL ?? "https://graph.facebook.com"}/${graphVersion()}`;

async function request<T>(token: string | null, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(path.startsWith("http") ? path : `${base()}/${path}`, {
      method: init.method ?? "GET",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await response.text();
  } catch (error) {
    // فشل الاتصال من الأساس معناه إن الطلب ما وصلش
    const code = (error as { cause?: { code?: string } }).cause?.code ?? "";
    const neverSent = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
    throw new MetaError(neverSent ? "تعذر الاتصال بميتا" : "انقطع الاتصال بميتا قبل الرد", 0, 0, !neverSent);
  }
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    if (response.ok) throw new MetaError("رد غير مفهوم من ميتا", 0, response.status, true);
  }
  if (!response.ok) {
    const error = (data.error ?? {}) as {
      message?: string;
      code?: number;
      error_user_msg?: string;
      error_data?: { details?: string };
    };
    throw new MetaError(
      error.error_data?.details ?? error.error_user_msg ?? error.message ?? `خطأ ${response.status} من ميتا`,
      error.code ?? 0,
      response.status,
      response.status >= 500 && error.code === undefined,
    );
  }
  return data as T;
}

export type PhoneInfo = {
  id: string;
  display_phone_number: string;
  verified_name: string;
  status?: string;
  is_on_biz_app?: boolean;
  quality_rating?: string;
  whatsapp_business_manager_messaging_limit?: string;
};

const PHONE_FIELDS = "id,display_phone_number,verified_name,status,is_on_biz_app,quality_rating,whatsapp_business_manager_messaging_limit";

export type MetaTemplate = {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  quality_score?: { score?: string };
  components: TemplateComponent[];
};

export async function listPhones(token: string, wabaId: string) {
  const query = new URLSearchParams({ fields: PHONE_FIELDS, limit: "100" });
  const { data } = await request<{ data: PhoneInfo[] }>(token, `${encodeURIComponent(wabaId)}/phone_numbers?${query}`);
  return data;
}

/** الرقم لازم يكون تابع لنفس حساب واتساب للأعمال */
export const findPhone = async (token: string, wabaId: string, phoneNumberId: string) =>
  (await listPhones(token, wabaId)).find((phone) => phone.id === phoneNumberId) ?? null;

/** تفعيل الرقم على Cloud API. لو عليه رمز تحقق بخطوتين لازم يتبعت نفسه، ولو مفيش فالرمز ده بيبقى رمزه */
export const registerPhone = (token: string, phoneNumberId: string, pin: string) =>
  request(token, `${encodeURIComponent(phoneNumberId)}/register`, { method: "POST", body: { messaging_product: "whatsapp", pin } });

export type PhoneImport = "smb_app_state_sync" | "history";
/** طلب جهات الاتصال أو المحادثات القديمة من موبايل العميل. البيانات نفسها بتوصل في إشعارات */
export const requestPhoneImport = (token: string, phoneNumberId: string, type: PhoneImport) =>
  request(token, `${encodeURIComponent(phoneNumberId)}/smb_app_data`, { method: "POST", body: { messaging_product: "whatsapp", sync_type: type } });

export type MetaAppKeys = { appId: string; appSecret: string };
const appToken = ({ appId, appSecret }: MetaAppKeys) => `${appId}|${appSecret}`;

/** بيفشل لو الـ App ID أو السر غلط */
export const readApp = (app: MetaAppKeys) => request<{ id: string; name: string }>(appToken(app), `${encodeURIComponent(app.appId)}?fields=id,name`);

/** الكود اللي بيرجع من تسجيل الدخول صالح 30 ثانية ولمرة واحدة */
export async function exchangeCode({ appId, appSecret }: MetaAppKeys, code: string) {
  const query = new URLSearchParams({ client_id: appId, client_secret: appSecret, code });
  const result = await request<{ access_token: string; expires_in?: number }>(null, `oauth/access_token?${query}`);
  return { token: result.access_token, expiresAt: result.expires_in ? new Date(Date.now() + result.expires_in * 1000) : null };
}

type TokenData = { is_valid?: boolean; expires_at?: number; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] };

/** تفاصيل المفتاح. بيفشل لو السر مش بتاع نفس التطبيق اللي طلّع المفتاح */
export async function inspectToken(app: MetaAppKeys, token: string) {
  const { data } = await request<{ data: TokenData }>(appToken(app), `debug_token?${new URLSearchParams({ input_token: token })}`);
  return {
    valid: data.is_valid !== false,
    /** صفر معناه إن المفتاح دايم */
    expiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null,
    scopes: data.scopes ?? [],
    /** فاضية لو الصلاحية على كل الحسابات، مش على حسابات محددة */
    accounts: data.granular_scopes?.find((item) => item.scope === "whatsapp_business_management")?.target_ids ?? [],
  };
}

/** التطبيق اللي طلّع المفتاح */
export const tokenApp = async (token: string) => (await request<{ id: string }>(token, "app?fields=id")).id;

/** الحسابات اللي اتعمل لها Assign للـ System user صاحب المفتاح */
export const assignedAccounts = async (token: string) =>
  (await request<{ data: { id: string }[] }>(token, "me/assigned_whatsapp_business_accounts")).data.map((account) => account.id);

/** الروابط اللي رسايل الرقم بتروح لها دلوقتي من التطبيق ده، والأولوية للرقم ثم الحساب ثم التطبيق */
export async function phoneCallbacks(token: string, phoneNumberId: string) {
  const { webhook_configuration: urls } = await request<{
    webhook_configuration?: { phone_number?: string; whatsapp_business_account?: string; application?: string };
  }>(token, `${encodeURIComponent(phoneNumberId)}?fields=webhook_configuration`);
  return { phone: urls?.phone_number || null, account: urls?.whatsapp_business_account || null, app: urls?.application || null };
}

export const clearPhoneCallback = (token: string, phoneNumberId: string) =>
  request(token, encodeURIComponent(phoneNumberId), { method: "POST", body: { webhook_configuration: { override_callback_uri: "" } } });

const WEBHOOK_FIELDS = ["messages", "message_template_status_update", "business_capability_update", "user_preferences"];
const PHONE_APP_FIELDS = ["account_update", "history", "smb_app_state_sync", "smb_message_echoes"];

/** من غير اشتراك على مستوى التطبيق ميتا ما بتبعتش حاجة. لو التطبيق عليه رابط شغال بنسيبه زي ما هو */
export async function ensureAppWebhook(app: MetaAppKeys, callbackUrl: string, verifyToken: string) {
  const path = `${encodeURIComponent(app.appId)}/subscriptions`;
  const { data } = await request<{ data: { object: string; active?: boolean; fields?: (string | { name: string })[] }[] }>(appToken(app), path);
  const current = data.find((item) => item.object === "whatsapp_business_account");
  if (current && current.active !== false) {
    if (!current.fields?.some((field) => (typeof field === "string" ? field : field.name) === "messages"))
      throw new MetaError("فعّل الحقل messages في تطبيقك عند ميتا، من WhatsApp ثم Configuration، وبعدها جرب الاتصال تاني", 0, 400);
    return;
  }
  const subscribe = (fields: string[]) =>
    request(appToken(app), path, {
      method: "POST",
      body: { object: "whatsapp_business_account", callback_url: callbackUrl, verify_token: verifyToken, fields: fields.join(",") },
    });
  try {
    await subscribe([...WEBHOOK_FIELDS, ...PHONE_APP_FIELDS]);
  } catch (error) {
    if (!(error instanceof MetaError) || error.code !== 100) throw error;
    // حقول الموبايل ممكن ما تكونش متاحة لكل التطبيقات
    await subscribe(WEBHOOK_FIELDS);
  }
}

export async function listTemplates(token: string, wabaId: string): Promise<MetaTemplate[]> {
  const all: MetaTemplate[] = [];
  let after: string | undefined;
  do {
    const query = new URLSearchParams({
      fields: "id,name,language,category,status,quality_score,components",
      limit: "100",
      ...(after ? { after } : {}),
    });
    const page = await request<{ data: MetaTemplate[]; paging?: { next?: string; cursors?: { after?: string } } }>(
      token,
      `${encodeURIComponent(wabaId)}/message_templates?${query}`,
    );
    all.push(...page.data);
    after = page.paging?.next ? page.paging.cursors?.after : undefined;
  } while (after);
  return all;
}

export async function subscribeWebhook(token: string, wabaId: string, callbackUrl: string, verifyToken: string) {
  const path = `${encodeURIComponent(wabaId)}/subscribed_apps`;
  // ميتا بتشترط اشتراك التطبيق الأول، وبعدها تغيير الرابط
  await request(token, path, { method: "POST" });
  await request(token, path, {
    method: "POST",
    body: { override_callback_uri: callbackUrl, verify_token: verifyToken },
  });
}

export type Recipient = { phone: string | null; waUserId: string | null };

const address = (to: Recipient) => (to.phone ? { to: to.phone } : { recipient: to.waUserId });

async function send(token: string, phoneNumberId: string, to: Recipient, reference: string, content: object) {
  const result = await request<{ messages?: { id: string }[] }>(token, `${phoneNumberId}/messages`, {
    method: "POST",
    body: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      ...address(to),
      // بيرجع لنا في إشعارات الحالة، فنعرف الرسالة حتى لو الرد ضاع
      biz_opaque_callback_data: reference,
      ...content,
    },
  });
  const wamid = result.messages?.[0]?.id;
  if (!wamid) throw new MetaError("ميتا ما رجعتش رقم الرسالة", 0, 200, true);
  return wamid;
}

export const sendText = (token: string, phoneNumberId: string, to: Recipient, reference: string, body: string) =>
  send(token, phoneNumberId, to, reference, { type: "text", text: { body, preview_url: true } });

export const sendTemplate = (
  token: string,
  phoneNumberId: string,
  to: Recipient,
  reference: string,
  template: { name: string; language: string; components: SendComponent[] },
) =>
  send(token, phoneNumberId, to, reference, {
    type: "template",
    template: { name: template.name, language: { code: template.language }, components: template.components },
  });

export async function downloadMedia(token: string, mediaId: string) {
  const { url } = await request<{ url: string }>(token, encodeURIComponent(mediaId));
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok || !response.body) throw new MetaError("تعذر تحميل الملف", 0, response.status);
  return response.body;
}

/** TIER_2K إلى 2000. بلا حد بيرجع null */
export function parseLimit(tier: string | undefined): number | null {
  if (!tier) return 250;
  if (/UNLIMITED/i.test(tier)) return null;
  const match = /(\d+)(K)?/i.exec(tier);
  return match ? Number(match[1]) * (match[2] ? 1000 : 1) : 250;
}

type Advice = { action: "retry" | "fail" | "pause"; text: string };

const RETRY = new Set([4, 80007, 130429, 131056, 131057, 131000, 131016, 133004]);
const PAUSE: Record<number, string> = {
  10: "مفتاح ميتا مالوش صلاحية الإرسال",
  190: "مفتاح ميتا انتهى، اربط الرقم من جديد",
  368: "ميتا موقفة الحساب مؤقتًا بسبب مخالفة",
  133010: "الرقم لسه مش مفعّل للإرسال، فعّله من إعدادات الشركة",
  131005: "مفتاح ميتا مالوش صلاحية الإرسال",
  131031: "حساب واتساب متوقف من ميتا",
  131042: "فيه مشكلة في طريقة الدفع عند ميتا",
  131048: "ميتا قيدت الإرسال من الرقم بسبب بلاغات العملاء",
  132001: "القالب مش موجود أو مش معتمد باللغة دي",
  132007: "ميتا رفضت محتوى القالب",
  132015: "ميتا وقفت القالب بسبب ضعف الجودة",
  132016: "ميتا قفلت القالب نهائيًا بسبب ضعف الجودة",
};
const FAIL: Record<number, string> = {
  131026: "الرقم مش على واتساب أو مش قادر يستقبل",
  131047: "عدى 24 ساعة على آخر رسالة من العميل، ابعت قالب",
  131049: "ميتا منعت الرسالة علشان العميل وصل لحد الرسايل التسويقية. استنى 24 ساعة على الأقل",
  131050: "العميل وقف الرسايل التسويقية من واتساب",
  131053: "تعذر تحميل الصورة أو الملف",
  132000: "عدد الخانات مش مطابق للقالب",
  132012: "قيمة خانة مش بالصيغة المطلوبة",
};

/** نعمل إيه لما ميتا ترفض رسالة */
export function advise(code: number, message = ""): Advice {
  if (PAUSE[code]) return { action: "pause", text: PAUSE[code] };
  if (RETRY.has(code)) return { action: "retry", text: "ميتا مشغولة، هنحاول تاني" };
  return { action: "fail", text: FAIL[code] ?? (message || "ميتا رفضت الرسالة") };
}

export const BLOCKING_CODES = Object.keys(PAUSE).map(Number);
