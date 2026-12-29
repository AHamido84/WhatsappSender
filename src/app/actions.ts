"use server";

import { and, count, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db";
import {
  autoRules,
  campaigns,
  channels,
  contacts,
  contactTags,
  conversations,
  memberships,
  messages,
  quickReplies,
  recipients,
  sessions,
  syncs,
  templates,
  users,
  workspaces,
} from "@/db/schema";
import { decrypt, encrypt, hashPassword, safeEqual } from "@/lib/crypto";
import { normalizePhone } from "@/lib/phone";
import { inspectTemplate, variableProblems } from "@/lib/template";
import { zonedTime } from "@/lib/time";
import { checkLogin, endSession, requireManager, requireOwner, requireSession, requireUser, startSession, teamOf } from "@/server/auth";
import { countAudience } from "@/server/audience";
import { requeueBlocked } from "@/server/campaigns";
import { activateChannel, connectChannel, connectWebhook, importFromPhone, syncTemplates } from "@/server/channels";
import { sendReply } from "@/server/conversations";
import { decodeCsv, ensureTags, parseContacts, saveContacts } from "@/server/import-contacts";
import { boardIdFrom, readServiceAccount, sheetIdFrom, SourceError } from "@/server/sources";
import { openSource } from "@/server/syncs";
import { BLOCKING_CODES, MetaError } from "@/server/meta";
import { chooseSignupPhone, completeSignup, saveMetaApp, type PhoneChoice } from "@/server/meta-app";

export type FormState = { error?: string; ok?: string } | null;

/** كل الصفحات بتتقرا من قاعدة البيانات، فبنجدد المفتوح منها */
const refresh = () => revalidatePath("/", "layout");

const uuid = z.uuid();
const text = (max: number) => z.string().trim().max(max);
const required = (label: string, max = 200) => text(max).min(1, `اكتب ${label}`);
const email = z.string().trim().toLowerCase().pipe(z.email("الإيميل مش صحيح"));
const password = z.string().min(10, "كلمة السر لازم 10 حروف على الأقل").max(200);
const firstIssue = (error: z.ZodError) => error.issues[0]?.message ?? "راجع البيانات";
const fields = (form: FormData) => Object.fromEntries(form.entries());
const splitList = (value: string) => value.split(/[،,]/).map((item) => item.trim()).filter(Boolean);
const isUnique = (error: unknown) =>
  [error, (error as { cause?: unknown })?.cause].some((item) => (item as { code?: string })?.code === "23505");

// ---- الدخول ----

export async function setupAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z
    .object({ company: required("اسم الشركة"), name: required("اسمك"), email, password, setupKey: z.string() })
    .safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const key = process.env.SETUP_KEY;
  if (!key) return { error: "حدد SETUP_KEY في إعدادات السيرفر الأول" };
  if (!safeEqual(parsed.data.setupKey, key)) return { error: "مفتاح الإعداد غلط" };
  const passwordHash = await hashPassword(parsed.data.password);
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`lock table users in exclusive mode`);
    const [existing] = await tx.select({ count: count() }).from(users);
    if (existing!.count > 0) return null;
    const [workspace] = await tx.insert(workspaces).values({ name: parsed.data.company }).returning();
    const [user] = await tx
      .insert(users)
      .values({ name: parsed.data.name, email: parsed.data.email, owner: true, passwordHash })
      .returning();
    return { userId: user!.id, workspaceId: workspace!.id };
  });
  if (!created) return { error: "البرنامج متجهز قبل كده. سجل دخول" };
  await startSession(created.userId);
  redirect(`/c/${created.workspaceId}/settings`);
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email, password: z.string().min(1, "اكتب كلمة السر").max(200) }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const result = await checkLogin(parsed.data.email, parsed.data.password);
  if (!result.userId) return { error: result.error };
  await startSession(result.userId);
  redirect("/");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

// ---- أرقام واتساب والقوالب ----

const metaId = (label: string) => z.string().trim().regex(/^\d{5,25}$/, `${label} لازم يكون أرقام بس`);

export async function connectChannelAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const parsed = z
    .object({
      wabaId: metaId("معرّف حساب واتساب للأعمال"),
      phoneNumberId: metaId("معرّف الرقم"),
      accessToken: required("مفتاح الوصول", 1000),
      appSecret: required("سر التطبيق", 200),
    })
    .safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  try {
    await connectChannel(workspace.id, parsed.data);
  } catch (error) {
    if (error instanceof MetaError) return { error: `ميتا رفضت الربط: ${error.message}` };
    throw error;
  }
  refresh();
  return { ok: "تم ربط الرقم وسحب القوالب" };
}

export async function saveMetaAppAction(_: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  const parsed = z.object({ appId: metaId("App ID"), appSecret: text(200), configId: metaId("Configuration ID") }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  let name: string;
  try {
    name = await saveMetaApp(parsed.data);
  } catch (error) {
    if (error instanceof MetaError) return { error: `ميتا ما قبلتش البيانات: ${error.message}` };
    throw error;
  }
  refresh();
  return { ok: `تمام، التطبيق «${name}» اتربط. زرار فيسبوك ظهر في إعدادات كل شركة` };
}

export type SignupState = { error?: string; ok?: string; choose?: { sealed: string; phones: PhoneChoice[] } } | null;

const optionalId = z.string().regex(/^\d{5,25}$/).optional().catch(undefined);
const signupSchema = z.union([
  z.object({ sealed: z.string().min(1).max(8000), phoneNumberId: z.string().regex(/^\d{5,25}$/) }),
  z.object({ code: z.string().min(1).max(4000), wabaId: optionalId, phoneNumberId: optionalId, importPhone: z.boolean().optional() }),
]);

export async function facebookSignupAction(_: SignupState, input: unknown): Promise<SignupState> {
  const { workspace } = await requireManager();
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) return { error: "فيسبوك ما رجعش بيانات كاملة، جرب تاني" };
  try {
    const result =
      "sealed" in parsed.data
        ? await chooseSignupPhone(workspace.id, parsed.data.sealed, parsed.data.phoneNumberId)
        : await completeSignup(workspace.id, parsed.data);
    if ("phones" in result) return { choose: result };
    refresh();
    return result.error
      ? { error: `الرقم ${result.phone} اتربط، بس فيه حاجة ناقصة. ${result.error}` }
      : { ok: `تم ربط ${result.phone} وسحب القوالب` };
  } catch (error) {
    if (error instanceof MetaError) return { error: `الربط ما كملش: ${error.message}` };
    throw error;
  }
}

export async function importFromPhoneAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const channel = await ownChannel(workspace.id, form.get("id"));
  if (!channel?.onPhoneApp) return { error: "الرقم مش موجود" };
  const { error } = await importFromPhone(channel);
  refresh();
  return error ? { error } : { ok: "طلبنا البيانات من ميتا، وهتظهر أول بأول" };
}

export async function activateChannelAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const pin = z.string().regex(/^(\d{6})?$/).safeParse(form.get("pin"));
  if (!pin.success) return { error: "الرمز لازم يكون 6 أرقام" };
  const channel = await ownChannel(workspace.id, form.get("id"));
  if (!channel) return { error: "الرقم مش موجود" };
  const { error } = await activateChannel(channel, pin.data || undefined);
  refresh();
  return error ? { error } : { ok: "الرقم اتفعّل وجاهز للإرسال" };
}

async function ownChannel(workspaceId: string, id: FormDataEntryValue | null) {
  const [channel] = await db
    .select()
    .from(channels)
    .where(and(eq(channels.id, uuid.parse(id)), eq(channels.workspaceId, workspaceId)));
  return channel;
}

export async function retryWebhookAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const channel = await ownChannel(workspace.id, form.get("id"));
  if (!channel) return { error: "الرقم مش موجود" };
  const ok = await connectWebhook(channel);
  refresh();
  return ok ? { ok: "استقبال الرسايل شغال" } : { error: "ميتا ما قدرتش توصل للرابط" };
}

export async function syncTemplatesAction(): Promise<FormState> {
  const { workspace } = await requireManager();
  const list = await db.select().from(channels).where(eq(channels.workspaceId, workspace.id));
  if (!list.length) return { error: "اربط رقم واتساب الأول من الإعدادات" };
  let total = 0;
  try {
    for (const channel of new Map(list.map((item) => [item.wabaId, item])).values()) total += await syncTemplates(channel);
  } catch (error) {
    if (error instanceof MetaError) return { error: `تعذر سحب القوالب: ${error.message}` };
    throw error;
  }
  refresh();
  return { ok: `تم سحب ${total} قالب` };
}

// ---- جهات الاتصال ----

const contactSchema = z.object({
  name: text(200),
  company: text(200),
  tags: text(1000),
  consent: z.enum(["unknown", "subscribed", "opted_out"]),
});

export async function saveContactAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, user, base } = await requireSession();
  const parsed = contactSchema.extend({ id: uuid.or(z.literal("")), phone: text(40) }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { id, tags: tagText, phone: rawPhone, consent, ...rest } = parsed.data;
  const phone = rawPhone ? normalizePhone(rawPhone, workspace.defaultCountry) : null;
  if (rawPhone && !phone) return { error: "الرقم مش صحيح. اكتبه بكود الدولة زي +20 100 123 4567" };

  const attrs: Record<string, string> = {};
  const values = form.getAll("attrValue");
  form.getAll("attrName").forEach((name, index) => {
    const key = String(name).trim().slice(0, 100);
    const value = String(values[index] ?? "").trim().slice(0, 1000);
    if (key && value) attrs[key] = value;
  });

  const [current] = id
    ? await db.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspace.id)))
    : [];
  if (id && !current) return { error: "جهة الاتصال مش موجودة" };
  if (!phone && !current?.waUserId) return { error: "اكتب رقم الموبايل" };
  const consentValues =
    consent === (current?.consent ?? "unknown")
      ? {}
      : { consent, consentAt: new Date(), consentSource: `سجلها ${user.name}` };
  try {
    const tagIds = await ensureTags(workspace.id, splitList(tagText));
    await db.transaction(async (tx) => {
      const row = { ...rest, phone, attrs, ...consentValues };
      const [saved] = current
        ? await tx.update(contacts).set(row).where(eq(contacts.id, current.id)).returning({ id: contacts.id })
        : await tx.insert(contacts).values({ ...row, workspaceId: workspace.id }).returning({ id: contacts.id });
      await tx.delete(contactTags).where(eq(contactTags.contactId, saved!.id));
      if (tagIds.size)
        await tx.insert(contactTags).values([...tagIds.values()].map((tagId) => ({ contactId: saved!.id, tagId })));
    });
  } catch (error) {
    if (isUnique(error)) return { error: "الرقم ده متسجل قبل كده" };
    throw error;
  }
  refresh();
  redirect(`${base}/contacts`);
}

export async function deleteContactAction(form: FormData) {
  const { workspace, base } = await requireManager();
  await db.delete(contacts).where(and(eq(contacts.id, uuid.parse(form.get("id"))), eq(contacts.workspaceId, workspace.id)));
  refresh();
  redirect(`${base}/contacts`);
}

export async function importContactsAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "اختار ملف CSV" };
  if (file.size > 4_000_000) return { error: "أقصى حجم للملف 4 ميجا" };
  const source = String(form.get("consentSource") ?? "").trim().slice(0, 200);
  const agreed = form.get("consent") === "on";
  if (agreed && !source) return { error: "اكتب العملاء وافقوا فين، زي «فورم الموقع»" };
  let parsed: ReturnType<typeof parseContacts>;
  try {
    parsed = parseContacts(decodeCsv(new Uint8Array(await file.arrayBuffer())), workspace.defaultCountry);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "تعذر قراءة الملف" };
  }
  if (!parsed.contacts.length) return { error: "مفيش أرقام صحيحة في الملف" };
  await saveContacts(workspace.id, parsed.contacts, {
    consentSource: agreed ? source : null,
    extraTags: splitList(String(form.get("tags") ?? "")),
  });
  refresh();
  const notes = [`تم حفظ ${parsed.contacts.length} جهة اتصال`];
  if (parsed.duplicates) notes.push(`${parsed.duplicates} رقم مكرر في الملف اتدمج`);
  if (parsed.invalid.length)
    notes.push(`${parsed.invalid.length} رقم غلط اتساب، في الصفوف ${parsed.invalid.slice(0, 10).join("، ")}${parsed.invalid.length > 10 ? " وغيرها" : ""}`);
  return { ok: notes.join(". ") };
}

// ---- الحملات ----

const tagList = z.array(uuid).max(50);
const attrFilter = z.object({ key: z.string().min(1).max(100), value: z.string().min(1).max(1000) }).nullable();
const audienceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("all"), attr: attrFilter, excludeTagIds: tagList }),
  z.object({
    type: z.literal("tags"),
    tagIds: tagList.min(1, "اختار وسم واحد على الأقل"),
    attr: attrFilter,
    excludeTagIds: tagList,
  }),
  z.object({
    type: z.literal("campaign"),
    campaignId: uuid,
    outcome: z.enum(["read_no_reply", "not_read", "replied"]),
    excludeTagIds: tagList,
  }),
  z.object({ type: z.literal("contact"), contactId: uuid, excludeTagIds: tagList }),
]);
const variablesSchema = z.record(
  z.string().max(100),
  z.object({
    source: z.enum(["name", "phone", "company", "attr", "text"]),
    value: z.string().max(2000),
    fallback: z.string().max(1000),
  }),
);
const campaignSchema = z.object({
  name: required("اسم الحملة"),
  channelId: uuid,
  templateId: uuid,
  audience: audienceSchema,
  variables: variablesSchema,
  /** وقت محلي بتوقيت الشركة، أو فاضي للإرسال فورًا */
  startAt: z.string().regex(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})?$/),
});

export async function previewAudienceAction(audience: unknown, category: string) {
  const { workspace } = await requireManager();
  const parsed = audienceSchema.safeParse(audience);
  return parsed.success ? countAudience(workspace.id, parsed.data, category) : { total: 0, allowed: 0 };
}

export async function createCampaignAction(input: unknown): Promise<FormState> {
  const { workspace, user, base } = await requireManager();
  const parsed = campaignSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { startAt, ...data } = parsed.data;
  const [row] = await db
    .select({ template: templates })
    .from(templates)
    .innerJoin(channels, and(eq(channels.wabaId, templates.wabaId), eq(channels.workspaceId, templates.workspaceId)))
    .where(
      and(eq(templates.id, data.templateId), eq(templates.workspaceId, workspace.id), eq(channels.id, data.channelId)),
    );
  if (!row) return { error: "القالب مش تابع للرقم ده" };
  if (row.template.status !== "APPROVED") return { error: "القالب لسه مش معتمد من ميتا" };
  const { fields: templateFields, unsupported } = inspectTemplate(row.template.category, row.template.components);
  if (unsupported) return { error: unsupported };
  const [problem] = variableProblems(templateFields, data.variables);
  if (problem) return { error: problem };
  const start = startAt ? zonedTime(startAt, workspace.timezone) : new Date();
  if (startAt && start < new Date()) return { error: "وقت الإرسال عدى. اختار وقت جاي" };
  const { allowed } = await countAudience(workspace.id, data.audience, row.template.category);
  if (!allowed) return { error: "مفيش عملاء ينفع نبعت لهم في الشريحة دي" };
  const [campaign] = await db
    .insert(campaigns)
    .values({ ...data, workspaceId: workspace.id, status: "scheduled", startAt: start, createdBy: user.id })
    .returning({ id: campaigns.id });
  redirect(`${base}/campaigns/${campaign!.id}`);
}

export async function campaignControlAction(form: FormData) {
  const { workspace } = await requireManager();
  const id = uuid.parse(form.get("id"));
  const action = z.enum(["pause", "resume", "cancel"]).parse(form.get("action"));
  const mine = and(eq(campaigns.id, id), eq(campaigns.workspaceId, workspace.id));
  if (action === "pause")
    await db
      .update(campaigns)
      .set({ status: "paused", pauseReason: "وقفها المستخدم", waitReason: null })
      .where(and(mine, eq(campaigns.status, "running")));
  if (action === "resume") {
    const [resumed] = await db
      .select({ id: campaigns.id })
      .from(campaigns)
      .where(and(mine, eq(campaigns.status, "paused")));
    if (resumed) {
      await requeueBlocked(id, BLOCKING_CODES);
      await db.update(campaigns).set({ status: "running", pauseReason: null }).where(and(mine, eq(campaigns.status, "paused")));
    }
  }
  if (action === "cancel")
    await db.transaction(async (tx) => {
      const [canceled] = await tx
        .update(campaigns)
        .set({ status: "canceled", finishedAt: new Date(), waitReason: null })
        .where(and(mine, sql`${campaigns.status} in ('scheduled', 'running', 'paused')`))
        .returning({ id: campaigns.id });
      if (canceled)
        await tx
          .update(recipients)
          .set({ status: "skipped", error: "الحملة اتلغت" })
          .where(and(eq(recipients.campaignId, id), eq(recipients.status, "queued")));
    });
  refresh();
}

// ---- المحادثات ----

async function ownConversation(workspaceId: string, id: FormDataEntryValue | null) {
  const [row] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, uuid.parse(id)), eq(conversations.workspaceId, workspaceId)));
  return row;
}

export async function replyAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, user } = await requireSession();
  const conversation = await ownConversation(workspace.id, form.get("id"));
  if (!conversation) return { error: "المحادثة مش موجودة" };
  const parsed = required("الرسالة", 4096).safeParse(form.get("body"));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (form.get("mode") === "note") {
    await db.insert(messages).values({
      workspaceId: workspace.id,
      conversationId: conversation.id,
      kind: "note",
      status: "sent",
      type: "note",
      body: parsed.data,
      sentBy: user.id,
    });
  } else {
    const error = await sendReply(workspace.id, conversation.id, parsed.data, user.id);
    refresh();
    if (error) return { error };
    if (!conversation.assignedTo)
      await db.update(conversations).set({ assignedTo: user.id }).where(eq(conversations.id, conversation.id));
  }
  refresh();
  return { ok: "" };
}

export async function updateConversationAction(form: FormData) {
  const { workspace } = await requireSession();
  const conversation = await ownConversation(workspace.id, form.get("id"));
  if (!conversation) return;
  const change: Partial<typeof conversations.$inferInsert> = {};
  if (form.has("open")) change.open = form.get("open") === "true";
  if (form.has("assignedTo")) {
    const assignee = String(form.get("assignedTo"));
    if (assignee) {
      const member = (await teamOf(workspace.id)).some((person) => person.id === assignee);
      if (!member) return;
    }
    change.assignedTo = assignee || null;
  }
  if (Object.keys(change).length)
    await db.update(conversations).set(change).where(eq(conversations.id, conversation.id));
  refresh();
}

export async function markReadAction(id: string) {
  const { workspace } = await requireSession();
  await db
    .update(conversations)
    .set({ unread: 0 })
    .where(and(eq(conversations.id, uuid.parse(id)), eq(conversations.workspaceId, workspace.id)));
}

// ---- الردود ----

export async function addQuickReplyAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const parsed = z.object({ title: required("العنوان", 60), body: required("نص الرد", 4096) }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  await db.insert(quickReplies).values({ ...parsed.data, workspaceId: workspace.id });
  refresh();
  return { ok: "تم حفظ الرد الجاهز" };
}

export async function addRuleAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const parsed = z
    .object({
      trigger: z.enum(["keyword", "first_message"]),
      keywords: text(500),
      reply: required("نص الرد", 4096),
      tag: text(60),
    })
    .safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { trigger, reply, tag } = parsed.data;
  const keywords = trigger === "keyword" ? splitList(parsed.data.keywords) : [];
  if (trigger === "keyword" && !keywords.length) return { error: "اكتب كلمة مفتاحية واحدة على الأقل" };
  const tagIds = await ensureTags(workspace.id, [tag]);
  await db.insert(autoRules).values({ workspaceId: workspace.id, trigger, keywords, reply, tagId: tagIds.get(tag) ?? null });
  refresh();
  return { ok: "تم تشغيل الرد التلقائي" };
}

export async function toggleRuleAction(form: FormData) {
  const { workspace } = await requireManager();
  await db
    .update(autoRules)
    .set({ active: sql`not ${autoRules.active}` })
    .where(and(eq(autoRules.id, uuid.parse(form.get("id"))), eq(autoRules.workspaceId, workspace.id)));
  refresh();
}

export async function deleteReplyAction(form: FormData) {
  const { workspace } = await requireManager();
  const table = form.get("kind") === "rule" ? autoRules : quickReplies;
  await db.delete(table).where(and(eq(table.id, uuid.parse(form.get("id"))), eq(table.workspaceId, workspace.id)));
  refresh();
}

// ---- مزامنة جهات الاتصال ----

export async function addSyncAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, base } = await requireManager();
  const parsed = z
    .object({
      kind: z.enum(["google_sheet", "monday"]),
      link: required("الرابط", 500),
      tab: text(100).default(""),
      secret: required("المفتاح", 10_000),
    })
    .safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { kind, link, tab, secret } = parsed.data;
  let id: string;
  try {
    if (kind === "google_sheet") readServiceAccount(secret);
    const remoteId = kind === "monday" ? boardIdFrom(link) : sheetIdFrom(link);
    const info = await openSource({ kind, remoteId, tab }, secret).describe();
    const [sync] = await db
      .insert(syncs)
      .values({
        workspaceId: workspace.id,
        kind,
        remoteId,
        tab: info.tab,
        name: info.title,
        columns: info.columns,
        secretEnc: encrypt(secret),
      })
      .returning({ id: syncs.id });
    id = sync!.id;
  } catch (error) {
    if (error instanceof SourceError) return { error: error.message };
    throw error;
  }
  redirect(`${base}/automation/sync/${id}`);
}

async function ownSync(workspaceId: string, id: FormDataEntryValue | null) {
  const [sync] = await db.select().from(syncs).where(and(eq(syncs.id, uuid.parse(id)), eq(syncs.workspaceId, workspaceId)));
  return sync;
}

export async function saveSyncAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, base } = await requireManager();
  const sync = await ownSync(workspace.id, form.get("id"));
  if (!sync) return { error: "المزامنة مش موجودة" };
  const known = new Set(sync.columns.map((column) => column.id));
  const column = z.string().refine((value) => value === "" || known.has(value), "العمود مش موجود");
  const parsed = z
    .object({
      phone: column.refine(Boolean, "اختار عمود الرقم"),
      name: column,
      company: column,
      tags: z.array(column).max(5),
      consent: z.enum(["none", "all", "column"]),
      consentColumn: column,
      consentSource: text(200),
      twoWay: z.boolean(),
      everyMinutes: z.coerce.number().int().min(5).max(1440),
    })
    .safeParse({ ...fields(form), tags: form.getAll("tags"), twoWay: form.get("twoWay") === "on" });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { everyMinutes, ...mapping } = parsed.data;
  if (mapping.consent === "column" && !mapping.consentColumn) return { error: "اختار عمود الموافقة" };
  if (mapping.consent !== "none" && !mapping.consentSource) return { error: "اكتب العملاء وافقوا فين" };
  await db
    .update(syncs)
    .set({ mapping, everyMinutes, active: true, nextRunAt: new Date(), lastError: null })
    .where(eq(syncs.id, sync.id));
  redirect(`${base}/automation`);
}

export async function refreshSyncColumnsAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const sync = await ownSync(workspace.id, form.get("id"));
  if (!sync) return { error: "المزامنة مش موجودة" };
  try {
    const { columns } = await openSource(sync, decrypt(sync.secretEnc)).describe();
    await db.update(syncs).set({ columns }).where(eq(syncs.id, sync.id));
  } catch (error) {
    if (error instanceof SourceError) return { error: error.message };
    throw error;
  }
  refresh();
  return { ok: "تم تحديث الأعمدة" };
}

export async function syncControlAction(form: FormData) {
  const { workspace } = await requireManager();
  const sync = await ownSync(workspace.id, form.get("id"));
  const action = z.enum(["run", "toggle", "delete"]).parse(form.get("action"));
  if (!sync) return;
  const mine = eq(syncs.id, sync.id);
  if (action === "delete") await db.delete(syncs).where(mine);
  else if (sync.mapping && action === "run") await db.update(syncs).set({ nextRunAt: new Date(), active: true }).where(mine);
  else if (sync.mapping) await db.update(syncs).set({ active: !sync.active }).where(mine);
  refresh();
}

// ---- الإعدادات والفريق ----

const hour = z.coerce.number().int().min(0).max(23);
const timezone = z.string().refine((zone) => Intl.supportedValuesOf("timeZone").includes(zone), "اختار توقيت صحيح");
const country = z.string().regex(/^[A-Z]{2}$/, "اختار الدولة");
const price = z.union([z.literal(""), z.coerce.number().min(0).max(100)]).transform((value) => (value === "" ? null : String(value)));

export async function saveWorkspaceAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireManager();
  const parsed = z
    .object({
      name: required("اسم الشركة"),
      timezone,
      defaultCountry: country,
      sendFromHour: hour,
      sendToHour: hour,
      marketingPrice: price,
      utilityPrice: price,
    })
    .safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  await db.update(workspaces).set(parsed.data).where(eq(workspaces.id, workspace.id));
  refresh();
  return { ok: "تم حفظ الإعدادات" };
}

const newPerson = z.object({ name: required("الاسم"), email, password });

/** عضو جديد في الشركة المفتوحة بس */
export async function addMemberAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, role: mine } = await requireManager();
  const parsed = newPerson.extend({ role: z.enum(["admin", "agent"]) }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { role, ...person } = parsed.data;
  if (role === "admin" && mine !== "owner") return { error: "المالك بس يقدر يضيف مدير" };
  const added = await createPerson(person, false, [{ workspaceId: workspace.id, role }]);
  if (!added)
    return { error: mine === "owner" ? "الإيميل ده عنده حساب. حدد شركاته من صفحة الفريق" : "الإيميل ده عنده حساب. اطلب من المالك يضيفه للشركة" };
  refresh();
  return { ok: `تم إضافة ${person.name}` };
}

export async function removeMemberAction(form: FormData) {
  const { workspace, user, role } = await requireManager();
  const id = uuid.parse(form.get("id"));
  if (id === user.id) return;
  const [removed] = await db
    .delete(memberships)
    .where(
      and(
        eq(memberships.userId, id),
        eq(memberships.workspaceId, workspace.id),
        role === "owner" ? undefined : eq(memberships.role, "agent"),
      ),
    )
    .returning();
  if (removed) await releaseConversations(id, [workspace.id]);
  refresh();
}

// ---- الشركات والفريق: المالك بس ----

type Access = { workspaceId: string; role: "admin" | "agent" };

async function createPerson(person: z.infer<typeof newPerson>, owner: boolean, access: Access[]) {
  const { password: plain, ...data } = person;
  const passwordHash = await hashPassword(plain);
  try {
    await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ ...data, owner, passwordHash }).returning({ id: users.id });
      if (access.length) await tx.insert(memberships).values(access.map((item) => ({ ...item, userId: user!.id })));
    });
    return true;
  } catch (error) {
    if (isUnique(error)) return false;
    throw error;
  }
}

/** محادثات اللي خرج من الشركة ترجع من غير مسؤول، علشان حد تاني يستلمها */
const releaseConversations = (userId: string, workspaceIds: string[]) =>
  db
    .update(conversations)
    .set({ assignedTo: null })
    .where(and(eq(conversations.assignedTo, userId), inArray(conversations.workspaceId, workspaceIds)));

/** صلاحية كل شركة جاية في خانة اسمها access:<id> */
async function readAccess(form: FormData) {
  const all = await db.select({ id: workspaces.id }).from(workspaces);
  const access: Access[] = [];
  for (const { id } of all) {
    const role = z.enum(["admin", "agent"]).safeParse(form.get(`access:${id}`));
    if (role.success) access.push({ workspaceId: id, role: role.data });
  }
  const owner = form.get("owner") === "on";
  return { owner, access: owner ? [] : access, all: all.map(({ id }) => id) };
}

export async function createCompanyAction(_: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  const parsed = z.object({ name: required("اسم الشركة"), timezone, defaultCountry: country }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const [workspace] = await db.insert(workspaces).values(parsed.data).returning({ id: workspaces.id });
  refresh();
  redirect(`/c/${workspace!.id}/settings`);
}

export async function addPersonAction(_: FormState, form: FormData): Promise<FormState> {
  await requireOwner();
  const parsed = newPerson.safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const { owner, access } = await readAccess(form);
  if (!owner && !access.length) return { error: "حدد شركة واحدة على الأقل" };
  if (!(await createPerson(parsed.data, owner, access))) return { error: "الإيميل ده متسجل قبل كده" };
  refresh();
  return { ok: `تم إضافة ${parsed.data.name}` };
}

export async function saveAccessAction(_: FormState, form: FormData): Promise<FormState> {
  const me = await requireOwner();
  const id = uuid.parse(form.get("id"));
  if (id === me.id) return { error: "ما ينفعش تغير صلاحيتك بنفسك" };
  const { owner, access, all } = await readAccess(form);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ owner }).where(eq(users.id, id));
    await tx.delete(memberships).where(eq(memberships.userId, id));
    if (access.length) await tx.insert(memberships).values(access.map((item) => ({ ...item, userId: id })));
  });
  const kept = new Set(access.map((item) => item.workspaceId));
  const lost = owner ? [] : all.filter((workspaceId) => !kept.has(workspaceId));
  if (lost.length) await releaseConversations(id, lost);
  refresh();
  return { ok: "تم حفظ الصلاحيات" };
}

export async function togglePersonAction(form: FormData) {
  const me = await requireOwner();
  const id = uuid.parse(form.get("id"));
  if (id === me.id) return;
  const [person] = await db.update(users).set({ active: sql`not ${users.active}` }).where(eq(users.id, id)).returning();
  if (person && !person.active) await db.delete(sessions).where(eq(sessions.userId, id));
  refresh();
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = z.object({ current: z.string().max(200), password }).safeParse(fields(form));
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const check = await checkLogin(user.email, parsed.data.current);
  if (!check.userId) return { error: "كلمة السر الحالية غلط" };
  await db.update(users).set({ passwordHash: await hashPassword(parsed.data.password) }).where(eq(users.id, user.id));
  // خروج من كل الأجهزة، ودخول جديد على الجهاز ده
  await db.delete(sessions).where(eq(sessions.userId, user.id));
  await startSession(user.id);
  return { ok: "تم تغيير كلمة السر" };
}
