import { sql } from "drizzle-orm";
import { db } from "@/db";

export type Period = 7 | 30 | 90;

export type CompanyStats = {
  id: string;
  /** الرسايل اللي ميتا قبلتها أو رفضتها خلال الفترة، موزعة على آخر نتيجة لكل عميل */
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  campaigns: number;
  reached: number;
  opened: number;
  /** نسبة الرد في الفترة اللي قبلها، علشان نقارن بيها */
  before: { reached: number; replied: number };
  cost: number;
  /** رسايل وصلت وسعرها مش متحدد في إعدادات الشركة */
  unpriced: number;
  optedOut: number;
  subscribed: number;
  contacts: number;
  waiting: number;
  /** نص المحادثات اتردت خلال المدة دي أو أقل */
  replyMinutes: number | null;
};

type Row = Record<string, string | number | null> & { id: string };
const byId = (rows: Row[]) => new Map(rows.map((row) => [row.id, row]));
const list = (ids: string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);

/** أرقام كل شركة على حدة. ids لازم تكون الشركات المسموحة للمستخدم */
export async function companyStats(ids: string[], days: Period, now = new Date()): Promise<CompanyStats[]> {
  if (!ids.length) return [];
  const from = new Date(now.getTime() - days * 86_400_000);
  const previous = new Date(now.getTime() - 2 * days * 86_400_000);
  const [sending, people, inbox, speed] = await Promise.all([
    // الرسالة اللي ميتا رفضتها فورًا مالهاش وقت إرسال، فبنحسبها بوقت المحاولة
    db.execute<Row>(sql`
      with r as (
        select c.workspace_id, c.id as campaign_id, r.status, r.replied_at is not null as replied,
          (r.status in ('delivered', 'read') or r.replied_at is not null) as reached,
          case when upper(t.category) = 'MARKETING' then w.marketing_price else w.utility_price end as price,
          coalesce(r.sent_at, r.claimed_at) >= ${from} as current
        from campaign_recipients r
        join campaigns c on c.id = r.campaign_id
        join templates t on t.id = c.template_id
        join workspaces w on w.id = c.workspace_id
        where c.workspace_id in (${list(ids)}) and r.status in ('sent', 'delivered', 'read', 'failed')
          and coalesce(r.sent_at, r.claimed_at) >= ${previous} and coalesce(r.sent_at, r.claimed_at) < ${now}
      )
      select workspace_id as id,
        (count(*) filter (where current and status = 'sent' and not replied))::int as sent,
        (count(*) filter (where current and status = 'delivered' and not replied))::int as delivered,
        (count(*) filter (where current and status = 'read' and not replied))::int as read,
        (count(*) filter (where current and replied))::int as replied,
        (count(*) filter (where current and status = 'failed' and not replied))::int as failed,
        (count(distinct campaign_id) filter (where current))::int as campaigns,
        (count(*) filter (where current and reached))::int as reached,
        (count(*) filter (where current and (status = 'read' or replied)))::int as opened,
        (count(*) filter (where not current and reached))::int as before_reached,
        (count(*) filter (where not current and replied))::int as before_replied,
        coalesce(sum(price) filter (where current and reached), 0)::float8 as cost,
        (count(*) filter (where current and reached and price is null))::int as unpriced
      from r group by workspace_id`),
    db.execute<Row>(sql`
      select workspace_id as id, count(*)::int as contacts,
        (count(*) filter (where consent = 'subscribed'))::int as subscribed,
        (count(*) filter (where consent = 'opted_out' and consent_at >= ${from}))::int as opted_out
      from contacts where workspace_id in (${list(ids)}) group by workspace_id`),
    db.execute<Row>(sql`
      select workspace_id as id, count(*)::int as waiting from conversations
      where workspace_id in (${list(ids)}) and open and unread > 0 group by workspace_id`),
    // من أول رسالة للعميل لحد أول رد من موظف. الردود التلقائية مش محسوبة
    db.execute<Row>(sql`
      with m as (
        select workspace_id, conversation_id, created_at, kind,
          lag(kind) over (partition by conversation_id order by created_at) as previous
        from messages
        where workspace_id in (${list(ids)}) and created_at >= ${from} and created_at < ${now}
          and (kind = 'in' or (kind = 'out' and sent_by is not null and status <> 'failed'))
      ), s as (
        select *, max(created_at) filter (where kind = 'in' and previous is distinct from 'in')
          over (partition by conversation_id order by created_at) as asked
        from m
      )
      select workspace_id as id, percentile_cont(0.5) within group (order by extract(epoch from created_at - asked) / 60)::float8 as minutes
      from s where kind = 'out' and previous = 'in' group by workspace_id`),
  ]);
  const [a, b, c, d] = [byId(sending.rows), byId(people.rows), byId(inbox.rows), byId(speed.rows)];
  return ids.map((id) => {
    const n = (row: Row | undefined, key: string) => Number(row?.[key] ?? 0);
    const s = a.get(id);
    return {
      id,
      sent: n(s, "sent"),
      delivered: n(s, "delivered"),
      read: n(s, "read"),
      replied: n(s, "replied"),
      failed: n(s, "failed"),
      campaigns: n(s, "campaigns"),
      reached: n(s, "reached"),
      opened: n(s, "opened"),
      before: { reached: n(s, "before_reached"), replied: n(s, "before_replied") },
      cost: n(s, "cost"),
      unpriced: n(s, "unpriced"),
      contacts: n(b.get(id), "contacts"),
      subscribed: n(b.get(id), "subscribed"),
      optedOut: n(b.get(id), "opted_out"),
      waiting: n(c.get(id), "waiting"),
      replyMinutes: d.has(id) ? n(d.get(id), "minutes") : null,
    };
  });
}

export type Issue = { id: string; text: string; href: string };

/** المشاكل اللي بتوقف شغل شركة ومحتاجة حد يتدخل */
export async function companyIssues(ids: string[]): Promise<Issue[]> {
  if (!ids.length) return [];
  const { rows } = await db.execute<Issue>(sql`
    select w.id, 'لسه مفيش رقم واتساب مربوط' as text, '/settings' as href from workspaces w
      where w.id in (${list(ids)}) and not exists (select 1 from channels c where c.workspace_id = w.id)
    union all
    select workspace_id, display_phone || ': ' || last_error, '/settings' from channels
      where workspace_id in (${list(ids)}) and last_error is not null
    union all
    select workspace_id, display_phone || ': الرقم لسه مش مفعّل للإرسال', '/settings' from channels
      where workspace_id in (${list(ids)}) and needs_register and last_error is null
    union all
    select workspace_id, display_phone || ': الربط بفيسبوك بينتهي قريب، سجّل الدخول من جديد', '/settings' from channels
      where workspace_id in (${list(ids)}) and token_expires_at < now() + interval '10 days'
    union all
    select workspace_id, display_phone || ': جودة الرقم عند ميتا ضعيفة، وممكن الحد اليومي يقل', '/settings' from channels
      where workspace_id in (${list(ids)}) and quality_rating = 'RED'
    union all
    select workspace_id, 'حملة «' || name || '» متوقفة: ' || coalesce(pause_reason, ''), '/campaigns/' || id from campaigns
      where workspace_id in (${list(ids)}) and status = 'paused'
    union all
    select workspace_id, 'مزامنة «' || name || '»: ' || last_error, '/automation' from syncs
      where workspace_id in (${list(ids)}) and last_error is not null`);
  return rows;
}

export const share = (part: number, whole: number) => (whole ? part / whole : null);
