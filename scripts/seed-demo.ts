import "./env";
import { count, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { campaigns, channels, memberships, quickReplies, templates, users, workspaces } from "@/db/schema";
import { encrypt, hashPassword, randomToken } from "@/lib/crypto";
import type { TemplateComponent } from "@/lib/types";
import { parseContacts, saveContacts } from "@/server/import-contacts";
import { DEMO, DEMO_NUMBERS } from "./mock-server";

const [existing] = await db.select({ count: count() }).from(users);
if (existing!.count > 0) throw new Error("The database already has accounts. Demo data only goes into an empty one.");

const password = process.env.DEMO_PASSWORD ?? randomToken().slice(0, 14);
const passwordHash = await hashPassword(password);
const names = ["منى عادل", "كريم سمير", "سارة فؤاد", "محمود رضا", "هالة نبيل", "طارق زكي", "ريم شوقي", "عمر حلمي", "دينا كمال", "باسم لطفي", "نهى سالم", "وليد فتحي"];

/** شركة بعملائها، من غير رقم واتساب */
async function company(name: string, prefix: string, size: number, groups: string[], cities: string[]) {
  const [workspace] = await db.insert(workspaces).values({ name, sendFromHour: 0, sendToHour: 0, marketingPrice: "0.05", utilityPrice: "0.01" }).returning();
  const rows = Array.from({ length: size }, (_, i) => `${names[i % names.length]},${prefix}${String(2_000_000 + i * 7).padStart(7, "0")},${groups[i % 3]},${cities[(i >> 1) % 3]}`);
  await saveContacts(workspace!.id, parseContacts(["الاسم,الرقم,الوسوم,المدينة", ...rows].join("\n"), "EG").contacts, { consentSource: "بيانات تجريبية", extraTags: [] });
  return workspace!.id;
}

type History = { name: string; body: string; daysAgo: number; read: number; replied: number; failed: number; minutes: number };

/** رقم مربوط وحملات قديمة بنتايجها ومحادثاتها، علشان شاشة المقارنة يبقى فيها بيانات */
async function history(workspaceId: string, number: (typeof DEMO_NUMBERS)[number], agent: string, list: History[]) {
  const [channel] = await db
    .insert(channels)
    .values({
      workspaceId, wabaId: number.wabaId, phoneNumberId: number.id, displayPhone: number.display_phone_number, verifiedName: number.verified_name,
      qualityRating: "GREEN", dailyLimit: 2000, accessTokenEnc: encrypt(DEMO.token), appSecretEnc: encrypt(DEMO.appSecret), verifyToken: randomToken(), webhookOk: true,
    })
    .returning();
  for (const [index, item] of list.entries()) {
    const components: TemplateComponent[] = [{ type: "BODY", text: item.body }];
    const [template] = await db
      .insert(templates)
      .values({ workspaceId, wabaId: number.wabaId, metaId: `demo-${number.id}-${index}`, name: `offer_${index + 1}`, language: "ar", category: "MARKETING", status: "APPROVED", components })
      .returning();
    const startAt = new Date(Date.now() - item.daysAgo * 86_400_000);
    const [campaign] = await db
      .insert(campaigns)
      .values({ workspaceId, channelId: channel!.id, templateId: template!.id, name: item.name, audience: { type: "all", attr: null, excludeTagIds: [] }, variables: {}, status: "done", startAt, finishedAt: startAt, createdAt: startAt })
      .returning();
    // نتيجة كل عميل من ترتيبه، فالنسب بتطلع زي المكتوبة فوق
    await db.execute(sql`
      insert into conversations (workspace_id, channel_id, contact_id, last_message_at)
      select ${workspaceId}, ${channel!.id}, id, ${startAt} from contacts where workspace_id = ${workspaceId} on conflict do nothing`);
    await db.execute(sql`
      with ranked as (
        select c.id as contact_id, v.id as conversation_id, (row_number() over (order by md5(c.id::text || ${String(index)})) - 1)::float8 / count(*) over () as place
        from contacts c join conversations v on v.contact_id = c.id where c.workspace_id = ${workspaceId}
      ), sent as (
        insert into campaign_recipients (campaign_id, contact_id, channel_id, status, claimed_at, sent_at, replied_at, error_code, error)
        select ${campaign!.id}::uuid, contact_id, ${channel!.id}::uuid,
          (case when place >= ${1 - item.failed}::float8 then 'failed' when place < ${item.read}::float8 then 'read' else 'delivered' end)::recipient_status,
          ${startAt}::timestamptz, ${startAt}::timestamptz, case when place < ${item.replied}::float8 then ${startAt}::timestamptz + interval '20 minutes' end,
          case when place >= ${1 - item.failed}::float8 then 131026 end, case when place >= ${1 - item.failed}::float8 then 'الرقم مش على واتساب أو مش قادر يستقبل' end
        from ranked
      ), said as (
        insert into messages (workspace_id, conversation_id, kind, status, type, body, sent_by, created_at)
        select ${workspaceId}::uuid, conversation_id, 'out'::message_kind, 'read'::message_status, 'template', ${item.body}::text, null::uuid, ${startAt}::timestamptz from ranked where place < ${item.replied}::float8
        union all select ${workspaceId}::uuid, conversation_id, 'in', 'received', 'text', 'عايز تفاصيل أكتر', null, ${startAt}::timestamptz + interval '20 minutes' from ranked where place < ${item.replied}::float8
        union all select ${workspaceId}::uuid, conversation_id, 'out', 'read', 'text', 'تحت أمرك، ابعت لي العنوان وهنأكد معاك.', ${agent}::uuid, ${startAt}::timestamptz + interval '20 minutes' + make_interval(secs => ${item.minutes * 60}::float8 * (0.5 + place / ${item.replied}::float8))
          from ranked where place < ${item.replied * 0.9}::float8
      )
      update conversations v set last_inbound_at = ${startAt}::timestamptz + interval '20 minutes', last_message_at = ${startAt}::timestamptz + interval '20 minutes',
        preview = 'عايز تفاصيل أكتر', unread = case when r.place >= ${item.replied * 0.9}::float8 then 1 else 0 end
      from ranked r where r.conversation_id = v.id and r.place < ${item.replied}::float8`);
  }
}

const people = await db
  .insert(users)
  .values([
    { name: "أحمد", email: "demo@example.com", owner: true, passwordHash },
    { name: "نورا", email: "sales@example.com", passwordHash },
    { name: "د. ليلى", email: "client@example.com", passwordHash },
  ])
  .returning();
const [owner, sales, client] = people;

const show = await company("معرض الندى", "0100", 48, ["جملة", "قطاعي", "عميل قديم"], ["القاهرة", "الجيزة", "طنطا"]);
await db.insert(quickReplies).values([
  { workspaceId: show, title: "العنوان", body: "المعرض مفتوح كل يوم من 11 الصبح لـ 10 بالليل." },
  { workspaceId: show, title: "طرق الدفع", body: "تقدر تدفع كاش عند الاستلام أو بالفيزا في المعرض." },
]);
const clinic = await company("عيادات لمسة", "0101", 320, ["جلدية", "ليزر", "أسنان"], ["القاهرة", "الإسكندرية", "المنصورة"]);
const burger = await company("برجر الميدان", "0111", 540, ["توصيل", "صالة", "عميل دايم"], ["القاهرة", "الجيزة", "المنيا"]);
await db.insert(memberships).values([
  { userId: sales!.id, workspaceId: show, role: "agent" },
  { userId: client!.id, workspaceId: clinic, role: "admin" },
]);
await history(clinic, DEMO_NUMBERS[1]!, client!.id, [
  { name: "عرض جلسات الليزر", body: "خصم 25% على باقات الليزر لحد آخر الشهر.", daysAgo: 41, read: 0.58, replied: 0.14, failed: 0.05, minutes: 50 },
  { name: "كشف جلدية مجاني", body: "كشف الجلدية مجاني مع أي جلسة الأسبوع ده.", daysAgo: 12, read: 0.72, replied: 0.23, failed: 0.04, minutes: 14 },
]);
await history(burger, DEMO_NUMBERS[2]!, owner!.id, [
  { name: "وجبة الجمعة", body: "وجبتين بسعر واحدة يوم الجمعة.", daysAgo: 36, read: 0.49, replied: 0.11, failed: 0.08, minutes: 60 },
  { name: "منيو الشتا", body: "منيو الشتا نزل، والتوصيل علينا في أول طلب.", daysAgo: 9, read: 0.44, replied: 0.07, failed: 0.12, minutes: 185 },
]);
await db.execute(sql`
  update contacts set consent = 'opted_out', consent_source = 'رسالة من العميل', consent_at = now() - interval '8 days'
  where id in (select id from contacts where workspace_id = ${burger} order by md5(id::text) limit 19)`);
await pool().end();
console.log(`Owner: demo@example.com, sales agent: sales@example.com, one company's admin: client@example.com. Password for all: ${password}`);
