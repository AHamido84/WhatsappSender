import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";

/** بديل محلي لميتا وGoogle Sheets وmonday، للتجربة والاختبارات من غير حسابات حقيقية */
export const DEMO = { wabaId: "100200300400500", phoneNumberId: "600700800900100", token: "demo-token", appSecret: "demo-secret", appId: "700800900100200", configId: "800900100200300" };

/** كل شركة تجريبية برقمها. الرقمين الأخار على نفس حساب واتساب للأعمال */
export const DEMO_NUMBERS = [
  { wabaId: DEMO.wabaId, id: DEMO.phoneNumberId, display_phone_number: "+20 100 000 0000", verified_name: "معرض الندى" },
  { wabaId: "100200300400501", id: "600700800900101", display_phone_number: "+20 100 000 0001", verified_name: "عيادات لمسة" },
  { wabaId: "100200300400502", id: "600700800900102", display_phone_number: "+20 100 000 0002", verified_name: "برجر الميدان" },
  { wabaId: "100200300400502", id: "600700800900103", display_phone_number: "+20 100 000 0003", verified_name: "حلويات الميدان" },
];

export const DEMO_TEMPLATES = [
  {
    id: "9001",
    name: "winter_offer",
    language: "ar",
    category: "MARKETING",
    status: "APPROVED",
    quality_score: { score: "GREEN" },
    components: [
      { type: "HEADER", format: "TEXT", text: "عرض الشتا وصل" },
      {
        type: "BODY",
        text: "أهلًا {{1}}، خصم {{2}} على كل المفروشات لحد يوم الخميس. التوصيل مجاني جوه {{3}}.",
        example: { body_text: [["منى", "20%", "القاهرة"]] },
      },
      { type: "FOOTER", text: "للإيقاف ابعت كلمة إيقاف" },
      { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "عايز أطلب" }, { type: "URL", text: "شوف العروض", url: "https://example.com/{{1}}", example: ["winter"] }] },
    ],
  },
  {
    id: "9002",
    name: "order_ready",
    language: "ar",
    category: "UTILITY",
    status: "APPROVED",
    components: [
      { type: "BODY", text: "{{customer_name}}، طلبك جاهز للاستلام.", example: { body_text_named_params: [{ param_name: "customer_name", example: "منى" }] } },
    ],
  },
  {
    id: "9003",
    name: "new_collection",
    language: "ar",
    category: "MARKETING",
    status: "PENDING",
    components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "التشكيلة الجديدة نزلت. ابعت لنا المقاس اللي يناسبك." }],
  },
];

type DemoNumber = (typeof DEMO_NUMBERS)[number];
export type Sent = { to?: string; recipient?: string; type: string; biz_opaque_callback_data: string; template?: { name: string; components: unknown[] }; text?: { body: string } };

export type MockOptions = {
  /** null يعني ما تبعتش إشعارات */
  webhookDelay: number | null;
  onSend?: (message: Sent) => { status: number; body: object } | "drop" | undefined;
};

const read = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

const answers = async (callback: string, token: string) => {
  const check = await fetch(`${callback}?${new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": token, "hub.challenge": "42" })}`).catch(() => null);
  return (await check?.text()) === "42";
};

export async function startMock(port: number, options: MockOptions) {
  const state = {
    sent: [] as Sent[],
    /** رابط الاستقبال لكل حساب واتساب للأعمال */
    callbacks: new Map<string, string>(),
    /** أكواد تسجيل الدخول بفيسبوك: كل كود لمرة واحدة، ومعاه الحسابات اللي العميل سمح بيها */
    codes: new Map<string, string[]>(),
    shared: [] as string[],
    /** حالة الرقم لو مش CONNECTED، ورمز التحقق بخطوتين لو عليه رمز */
    phoneStatus: new Map<string, string>(),
    /** أرقام شغالة على الموبايل كمان، واللي اتطلب من بياناتها */
    onPhoneApp: new Set<string>(),
    phoneImports: [] as string[],
    pins: new Map<string, string>(),
    /** تفاصيل المفتاح، والحسابات المتعيّنة للـ System user */
    token: { expires_at: 0, scopes: ["whatsapp_business_management", "whatsapp_business_messaging"] },
    assigned: [] as string[],
    /** اشتراك التطبيق نفسه، والرابط اللي على مستوى الرقم */
    appWebhook: null as { callback_url: string; fields: string[] } | null,
    refusedFields: [] as string[],
    phoneCallbacks: new Map<string, string>(),
    templates: structuredClone(DEMO_TEMPLATES) as Record<string, unknown>[],
    sheet: [
      ["الاسم", "رقم الموبايل", "الحالة", "المدينة", "موافق"],
      ["منى عادل", "01001234561", "عميل جملة", "القاهرة", "نعم"],
      ["كريم سمير", "01112345672", "مهتم", "طنطا", "نعم"],
      ["سارة فؤاد", 1223456783, "عميل جملة", "الجيزة", "لا"],
    ] as (string | number)[][],
    board: {
      columns: [
        { id: "name", title: "Name", type: "name" },
        { id: "phone_1", title: "Phone", type: "phone" },
        { id: "status_1", title: "Status", type: "status" },
        { id: "text_city", title: "City", type: "text" },
      ],
      items: [
        { name: "يوسف حسن", column_values: [{ id: "phone_1", text: "+20 100 999 1111", phone: "201009991111" }, { id: "status_1", text: "Lead" }, { id: "text_city", text: "أسوان" }] },
        { name: "هدى علي", column_values: [{ id: "phone_1", text: "+966501234567", phone: "966501234567" }, { id: "status_1", text: "Customer" }, { id: "text_city", text: "جدة" }] },
      ],
    },
  };

  const deliver = async (number: DemoNumber, value: object) => {
    const callback = state.callbacks.get(number.wabaId);
    if (!callback) return;
    const metadata = { phone_number_id: number.id, display_phone_number: number.display_phone_number };
    const body = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: number.wabaId, changes: [{ field: "messages", value: { metadata, ...value } }] }] });
    await fetch(callback, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", DEMO.appSecret).update(body).digest("hex")}` },
      body,
    }).catch((error) => console.error("webhook delivery failed", error.message));
  };
  const status = (number: DemoNumber, id: string, message: Sent, name: string, code?: number) =>
    deliver(number, {
      statuses: [{ id, status: name, recipient_id: message.to, biz_opaque_callback_data: message.biz_opaque_callback_data, ...(code ? { errors: [{ code }] } : {}) }],
    });
  const inbound = (number: DemoNumber, from: string, text: string) =>
    deliver(number, {
      contacts: [{ wa_id: from, user_id: `EG.${from}`, profile: { name: "" } }],
      messages: [{ id: `wamid.in.${randomUUID()}`, from, from_user_id: `EG.${from}`, type: "text", timestamp: String(Math.floor(Date.now() / 1000)), text: { body: text } }],
    });

  /** نتيجة كل عميل بتتحدد من آخر رقم في موبايله */
  const simulate = (number: DemoNumber, id: string, message: Sent, delay: number) => {
    const last = Number(message.to?.at(-1) ?? 1);
    const steps: (() => Promise<void>)[] = [() => status(number, id, message, "sent")];
    if (last === 9) steps.push(() => status(number, id, message, "failed", 131049));
    else {
      steps.push(() => status(number, id, message, "delivered"));
      if (last > 2) steps.push(() => status(number, id, message, "read"));
      if (last > 5 && message.type === "template")
        steps.push(() => inbound(number, message.to!, ["عايز أطلب", "بكام السعر؟", "التوصيل بياخد قد إيه؟"][last % 3]!));
    }
    steps.forEach((step, index) => setTimeout(step, delay * (index + 1) + Math.random() * delay));
  };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url!, "http://mock");
    const path = decodeURIComponent(url.pathname);
    const body = await read(request);
    const reply = (code: number, data: object) => {
      response.writeHead(code, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };

    // Google
    if (path === "/token") return reply(200, { access_token: "google-demo" });
    if (path.startsWith("/v4/spreadsheets/")) {
      if (path.endsWith(":append")) {
        state.sheet.push(...(JSON.parse(body) as { values: string[][] }).values);
        return reply(200, {});
      }
      if (path.includes("/values/")) return reply(200, { values: state.sheet });
      return reply(200, { properties: { title: "عملاء المعرض" }, sheets: [{ properties: { title: "العملاء" } }] });
    }

    // monday
    if (path === "/monday") {
      const { query, variables } = JSON.parse(body) as { query: string; variables: Record<string, string> };
      if (query.includes("create_item")) {
        const values = JSON.parse(variables.values!) as Record<string, { phone: string }>;
        state.board.items.push({ name: variables.name!, column_values: [{ id: "phone_1", text: values.phone_1!.phone, phone: values.phone_1!.phone }, { id: "status_1", text: "" }, { id: "text_city", text: "" }] });
        return reply(200, { data: { create_item: { id: "1" } } });
      }
      if (query.includes("next_items_page")) return reply(200, { data: { next_items_page: { cursor: null, items: state.board.items.slice(1) } } });
      if (query.includes("items_page")) return reply(200, { data: { boards: [{ items_page: { cursor: "next", items: state.board.items.slice(0, 1) } }] } });
      return reply(200, { data: { boards: [{ name: "Sales leads", columns: state.board.columns }] } });
    }

    // ميتا
    if (path.endsWith("/oauth/access_token")) {
      const accounts = state.codes.get(url.searchParams.get("code")!);
      state.codes.delete(url.searchParams.get("code")!);
      if (url.searchParams.get("client_id") !== DEMO.appId || url.searchParams.get("client_secret") !== DEMO.appSecret || !accounts)
        return reply(400, { error: { message: "This authorization code has expired.", code: 100 } });
      state.shared = accounts;
      return reply(200, { access_token: DEMO.token, token_type: "bearer", expires_in: 5_184_000 });
    }
    if (request.headers.authorization === `Bearer ${DEMO.appId}|${DEMO.appSecret}`) {
      if (path.endsWith("/debug_token"))
        return reply(200, { data: { is_valid: true, ...state.token, granular_scopes: [{ scope: "whatsapp_business_management", ...(state.shared.length ? { target_ids: state.shared } : {}) }] } });
      if (path.endsWith("/subscriptions")) {
        if (request.method === "GET")
          return reply(200, { data: state.appWebhook ? [{ object: "whatsapp_business_account", active: true, callback_url: state.appWebhook.callback_url, fields: state.appWebhook.fields.map((name) => ({ name, version: "v26.0" })) }] : [] });
        const { callback_url: callback, verify_token: token, fields } = JSON.parse(body) as Record<string, string>;
        if (fields!.split(",").some((field) => state.refusedFields.includes(field))) return reply(400, { error: { message: "Invalid field", code: 100 } });
        if (!(await answers(callback!, token!))) return reply(400, { error: { message: "Callback verification failed", code: 2200 } });
        state.appWebhook = { callback_url: callback!, fields: fields!.split(",") };
        return reply(200, { success: true });
      }
      if (path.endsWith(`/${DEMO.appId}`)) return reply(200, { id: DEMO.appId, name: "تطبيق الوكالة" });
    }
    if (request.headers.authorization !== `Bearer ${DEMO.token}`) return reply(401, { error: { message: "Invalid OAuth access token", code: 190 } });
    const node = path.split("/").at(-2)!;
    if (path.endsWith("/app")) return reply(200, { id: DEMO.appId });
    if (path.endsWith("/me/assigned_whatsapp_business_accounts")) return reply(200, { data: state.assigned.map((id) => ({ id })) });
    const single = DEMO_NUMBERS.find((number) => path.endsWith(`/${number.id}`));
    if (single && request.method === "POST") {
      state.phoneCallbacks.delete(single.id);
      return reply(200, { success: true });
    }
    if (single)
      return reply(200, {
        id: single.id,
        webhook_configuration: { phone_number: state.phoneCallbacks.get(single.id), whatsapp_business_account: state.callbacks.get(single.wabaId), application: state.appWebhook?.callback_url },
      });
    if (path.endsWith("/phone_numbers"))
      return reply(200, {
        data: DEMO_NUMBERS.filter((number) => number.wabaId === node).map(({ id, display_phone_number, verified_name }) => ({
          id, display_phone_number, verified_name, status: state.phoneStatus.get(id) ?? "CONNECTED", is_on_biz_app: state.onPhoneApp.has(id), quality_rating: "GREEN", whatsapp_business_manager_messaging_limit: "TIER_2K",
        })),
      });
    if (path.endsWith("/smb_app_data")) {
      const { sync_type: type } = JSON.parse(body) as { sync_type: string };
      if (!state.onPhoneApp.has(node) || state.phoneImports.includes(type)) return reply(400, { error: { message: "Sync can only be requested once", code: 2593108 } });
      state.phoneImports.push(type);
      return reply(200, { messaging_product: "whatsapp", request_id: randomUUID() });
    }
    if (path.endsWith("/register")) {
      if (state.onPhoneApp.has(node)) return reply(400, { error: { message: "Number is on the WhatsApp Business app", code: 100 } });
      const { pin } = JSON.parse(body) as { pin: string };
      if (state.pins.has(node) && state.pins.get(node) !== pin) return reply(400, { error: { message: "Two step verification PIN Mismatch", code: 133005 } });
      state.pins.set(node, pin);
      state.phoneStatus.delete(node);
      return reply(200, { success: true });
    }
    if (path.endsWith("/message_templates")) {
      // صفحتين علشان نختبر سحب كل الصفحات
      const second = url.searchParams.get("after") === "p2";
      return reply(200, { data: second ? state.templates.slice(2) : state.templates.slice(0, 2), paging: second ? {} : { next: "yes", cursors: { after: "p2" } } });
    }
    if (path.endsWith("/subscribed_apps")) {
      const { override_callback_uri: callback, verify_token: token } = body ? JSON.parse(body) : {};
      if (callback) {
        if (!(await answers(callback, token))) return reply(400, { error: { message: "Callback verification failed", code: 2200 } });
        state.callbacks.set(node, callback);
      }
      return reply(200, { success: true });
    }
    if (path.endsWith("/messages")) {
      const message = JSON.parse(body) as Sent;
      state.sent.push(message);
      const forced = options.onSend?.(message);
      if (forced === "drop") return request.socket.destroy();
      if (forced) return reply(forced.status, forced.body);
      if (message.to?.endsWith("0")) return reply(400, { error: { message: "Message undeliverable", code: 131026 } });
      const id = `wamid.${randomUUID()}`;
      const number = DEMO_NUMBERS.find((item) => item.id === node);
      if (options.webhookDelay !== null && number) simulate(number, id, message, options.webhookDelay);
      return reply(200, { messages: [{ id }] });
    }
    return reply(404, { error: { message: "Unknown path", code: 100 } });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { port: bound } = server.address() as { port: number };
  return { state, url: `http://127.0.0.1:${bound}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}
