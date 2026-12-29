import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Audience, SourceColumn, SyncMapping, TemplateComponent, VariableMap } from "@/lib/types";

const id = () => uuid("id").primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();
const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

export const memberRole = pgEnum("member_role", ["admin", "agent"]);
export const consentEnum = pgEnum("consent", ["unknown", "subscribed", "opted_out"]);
export const campaignStatus = pgEnum("campaign_status", ["scheduled", "running", "paused", "done", "canceled"]);
export const recipientStatus = pgEnum("recipient_status", [
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
  "skipped",
]);
export const messageStatus = pgEnum("message_status", ["pending", "sent", "delivered", "read", "failed", "received"]);
export const messageKind = pgEnum("message_kind", ["in", "out", "note"]);
export const syncKind = pgEnum("sync_kind", ["google_sheet", "monday"]);
export const ruleTrigger = pgEnum("rule_trigger", ["keyword", "first_message"]);

/** شركة من الشركات اللي بنديرها. كل بياناتها وربطها وإعداداتها مستقلة */
export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Africa/Cairo"),
  defaultCountry: text("default_country").notNull().default("EG"),
  /** ساعات الإرسال المسموحة للحملات التسويقية بتوقيت الشركة */
  sendFromHour: integer("send_from_hour").notNull().default(10),
  sendToHour: integer("send_to_hour").notNull().default(21),
  marketingPrice: numeric("marketing_price", { precision: 10, scale: 4 }),
  utilityPrice: numeric("utility_price", { precision: 10, scale: 4 }),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    /** بيدير كل الشركات والفريق، من غير ما يتضاف لكل شركة */
    owner: boolean("owner").notNull().default(false),
    passwordHash: text("password_hash").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email").on(t.email)],
);

/** مين يدخل على أنهي شركة وبأي صلاحية */
export const memberships = pgTable(
  "memberships",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: workspaceId(),
    role: memberRole("role").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.workspaceId] }), index("memberships_workspace").on(t.workspaceId)],
);

export const sessions = pgTable("sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
});

export const loginAttempts = pgTable(
  "login_attempts",
  { id: id(), email: text("email").notNull(), createdAt: createdAt() },
  (t) => [index("login_attempts_email").on(t.email, t.createdAt)],
);

/** رقم واتساب مربوط من ميتا */
export const channels = pgTable(
  "channels",
  {
    id: id(),
    workspaceId: workspaceId(),
    wabaId: text("waba_id").notNull(),
    phoneNumberId: text("phone_number_id").notNull(),
    displayPhone: text("display_phone").notNull(),
    verifiedName: text("verified_name").notNull(),
    qualityRating: text("quality_rating"),
    /** أقصى عدد عملاء خلال 24 ساعة. null يعني بلا حد */
    dailyLimit: integer("daily_limit").default(250),
    perSecond: integer("per_second").notNull().default(20),
    accessTokenEnc: text("access_token_enc").notNull(),
    appSecretEnc: text("app_secret_enc").notNull(),
    verifyToken: text("verify_token").notNull(),
    webhookOk: boolean("webhook_ok").notNull().default(false),
    lastError: text("last_error"),
    /** الرقم لسه مش مفعّل على Cloud API، فميتا مش هتقبل منه أي رسالة */
    needsRegister: boolean("needs_register").notNull().default(false),
    /** رمز التحقق بخطوتين اللي اتحدد وقت التفعيل */
    pinEnc: text("pin_enc"),
    /** Coexistence: الرقم شغال على تطبيق واتساب للأعمال وعلى البرنامج مع بعض */
    onPhoneApp: boolean("on_phone_app").notNull().default(false),
    /** اللي اتطلب من ميتا من بيانات الموبايل. كل نوع بيتطلب مرة واحدة بس، وخلال 24 ساعة من الربط */
    phoneImports: text("phone_imports").array().notNull().default([]),
    /** null يعني المفتاح دايم أو مش معروف */
    tokenExpiresAt: at("token_expires_at"),
    lastSyncedAt: at("last_synced_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("channels_phone").on(t.phoneNumberId), index("channels_workspace").on(t.workspaceId)],
);

export const templates = pgTable(
  "templates",
  {
    id: id(),
    workspaceId: workspaceId(),
    wabaId: text("waba_id").notNull(),
    metaId: text("meta_id").notNull(),
    name: text("name").notNull(),
    language: text("language").notNull(),
    category: text("category").notNull(),
    status: text("status").notNull(),
    quality: text("quality"),
    components: jsonb("components").$type<TemplateComponent[]>().notNull(),
    syncedAt: at("synced_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("templates_key").on(t.workspaceId, t.wabaId, t.name, t.language)],
);

export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    workspaceId: workspaceId(),
    /** أرقام فقط بصيغة دولية من غير +، زي 201001234567 */
    phone: text("phone"),
    /** معرّف واتساب للعميل اللي مخبي رقمه */
    waUserId: text("wa_user_id"),
    username: text("username"),
    name: text("name").notNull().default(""),
    company: text("company").notNull().default(""),
    attrs: jsonb("attrs").$type<Record<string, string>>().notNull().default({}),
    consent: consentEnum("consent").notNull().default("unknown"),
    consentSource: text("consent_source"),
    consentAt: at("consent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("contacts_phone").on(t.workspaceId, t.phone),
    uniqueIndex("contacts_wa_user").on(t.workspaceId, t.waUserId),
    index("contacts_created").on(t.workspaceId, t.createdAt),
  ],
);

export const tags = pgTable(
  "tags",
  { id: id(), workspaceId: workspaceId(), name: text("name").notNull() },
  (t) => [uniqueIndex("tags_name").on(t.workspaceId, t.name)],
);

export const contactTags = pgTable(
  "contact_tags",
  {
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.contactId, t.tagId] }), index("contact_tags_tag").on(t.tagId)],
);

export const campaigns = pgTable(
  "campaigns",
  {
    id: id(),
    workspaceId: workspaceId(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channels.id),
    templateId: uuid("template_id")
      .notNull()
      .references(() => templates.id),
    name: text("name").notNull(),
    audience: jsonb("audience").$type<Audience>().notNull(),
    variables: jsonb("variables").$type<VariableMap>().notNull(),
    status: campaignStatus("status").notNull(),
    pauseReason: text("pause_reason"),
    /** سبب انتظار مؤقت: ساعات الهدوء أو حد ميتا اليومي */
    waitReason: text("wait_reason"),
    startAt: at("start_at").notNull(),
    finishedAt: at("finished_at"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("campaigns_workspace").on(t.workspaceId, t.createdAt), index("campaigns_due").on(t.status, t.startAt)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    workspaceId: workspaceId(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channels.id),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    open: boolean("open").notNull().default(true),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),
    unread: integer("unread").notNull().default(0),
    preview: text("preview").notNull().default(""),
    lastInboundAt: at("last_inbound_at"),
    lastMessageAt: at("last_message_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("conversations_key").on(t.channelId, t.contactId),
    index("conversations_recent").on(t.workspaceId, t.lastMessageAt),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    workspaceId: workspaceId(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    kind: messageKind("kind").notNull(),
    status: messageStatus("status").notNull(),
    wamid: text("wamid"),
    type: text("type").notNull(),
    body: text("body").notNull().default(""),
    mediaId: text("media_id"),
    mediaMime: text("media_mime"),
    error: text("error"),
    sentBy: uuid("sent_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("messages_wamid").on(t.wamid), index("messages_thread").on(t.conversationId, t.createdAt), index("messages_workspace").on(t.workspaceId, t.createdAt)],
);

export const recipients = pgTable(
  "campaign_recipients",
  {
    id: id(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    channelId: uuid("channel_id").notNull(),
    status: recipientStatus("status").notNull().default("queued"),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
    claimedAt: at("claimed_at"),
    sentAt: at("sent_at"),
    repliedAt: at("replied_at"),
    errorCode: integer("error_code"),
    error: text("error"),
  },
  (t) => [
    uniqueIndex("recipients_key").on(t.campaignId, t.contactId),
    index("recipients_queue").on(t.campaignId, t.nextAttemptAt).where(sql`${t.status} = 'queued'`),
    index("recipients_message").on(t.messageId),
    index("recipients_sent").on(t.channelId, t.sentAt),
    index("recipients_contact").on(t.contactId, t.sentAt),
  ],
);

export const quickReplies = pgTable("quick_replies", {
  id: id(),
  workspaceId: workspaceId(),
  title: text("title").notNull(),
  body: text("body").notNull(),
});

export const autoRules = pgTable("auto_rules", {
  id: id(),
  workspaceId: workspaceId(),
  trigger: ruleTrigger("trigger").notNull(),
  keywords: text("keywords").array().notNull().default([]),
  reply: text("reply").notNull(),
  tagId: uuid("tag_id").references(() => tags.id, { onDelete: "set null" }),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/** كل إشعار من ميتا بيتسجل الأول، والعامل بيعالجه بعدها */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: id(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    payload: jsonb("payload").$type<unknown>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: at("next_attempt_at").notNull().defaultNow(),
    processedAt: at("processed_at"),
    error: text("error"),
    receivedAt: at("received_at").notNull().defaultNow(),
  },
  (t) => [index("webhook_pending").on(t.nextAttemptAt).where(sql`${t.processedAt} is null`)],
);

/** مصدر خارجي لجهات الاتصال بيتزامن تلقائيًا */
export const syncs = pgTable(
  "syncs",
  {
    id: id(),
    workspaceId: workspaceId(),
    kind: syncKind("kind").notNull(),
    name: text("name").notNull(),
    /** ملف حساب الخدمة من جوجل، أو مفتاح monday */
    secretEnc: text("secret_enc").notNull(),
    remoteId: text("remote_id").notNull(),
    /** اسم الورقة جوه ملف جوجل */
    tab: text("tab").notNull().default(""),
    columns: jsonb("columns").$type<SourceColumn[]>().notNull(),
    /** null لحد ما المستخدم يحدد الأعمدة */
    mapping: jsonb("mapping").$type<SyncMapping>(),
    everyMinutes: integer("every_minutes").notNull().default(15),
    active: boolean("active").notNull().default(false),
    nextRunAt: at("next_run_at").notNull().defaultNow(),
    lastRunAt: at("last_run_at"),
    lastResult: text("last_result"),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [index("syncs_due").on(t.active, t.nextRunAt)],
);

/** العملاء اللي المزامنة شافتهم قبل كده، علشان اللي يتمسح من المصدر ما يرجعش يتضاف */
export const syncLinks = pgTable(
  "sync_links",
  {
    syncId: uuid("sync_id")
      .notNull()
      .references(() => syncs.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    /** الوسوم اللي جت من المصدر، وبتتغير لما يتغير */
    tags: text("tags").array().notNull().default([]),
  },
  (t) => [primaryKey({ columns: [t.syncId, t.contactId] })],
);

/** مين شغال على إيه دلوقتي، علشان نفس الشغل ما يتعملش مرتين في نفس الوقت */
export const leases = pgTable("leases", {
  name: text("name").primaryKey(),
  holder: uuid("holder").notNull(),
  until: at("until").notNull(),
});

/** تطبيق ميتا بتاع الوكالة، صف واحد بس. منه كل الشركات بتربط أرقامها بتسجيل الدخول بفيسبوك */
export const metaApp = pgTable("meta_app", {
  id: integer("id").primaryKey().default(1),
  appId: text("app_id").notNull(),
  name: text("name").notNull(),
  appSecretEnc: text("app_secret_enc").notNull(),
  configId: text("config_id").notNull(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});
