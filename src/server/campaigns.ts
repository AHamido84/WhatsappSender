import { and, asc, eq, inArray, isNull, lt, lte, notExists, sql } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, channels, contacts, conversations, messages, recipients, templates, workspaces } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { buildSendComponents, inspectTemplate, missingFields, renderTemplate, resolveValue } from "@/lib/template";
import { audienceFilter, consentFilter } from "./audience";
import { ensureConversation } from "./conversations";
import { advise, MetaError, sendTemplate } from "./meta";

const MAX_ATTEMPTS = 5;
export const WAIT_LIMIT = "وصلنا للحد اليومي من ميتا، والإرسال هيكمل تلقائيًا لما الحد يتجدد";
export const UNKNOWN_RESULT = "الاتصال انقطع قبل تأكيد ميتا. ما بنعيدش الإرسال علشان الرسالة ما توصلش مرتين";

type Campaign = typeof campaigns.$inferSelect;
type Channel = typeof channels.$inferSelect;
type Template = typeof templates.$inferSelect;

/** الحملات اللي جه وقتها: نثبت قايمة العملاء ونبدأ */
export async function startDueCampaigns(now = new Date()) {
  const due = await db
    .select({ id: campaigns.id })
    .from(campaigns)
    .where(and(eq(campaigns.status, "scheduled"), lte(campaigns.startAt, now)));
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ campaign: campaigns, category: templates.category })
        .from(campaigns)
        .innerJoin(templates, eq(templates.id, campaigns.templateId))
        .where(and(eq(campaigns.id, id), eq(campaigns.status, "scheduled")))
        .for("update", { of: campaigns, skipLocked: true });
      if (!row) return;
      const { campaign, category } = row;
      await tx.execute(sql`
        insert into campaign_recipients (campaign_id, contact_id, channel_id)
        select ${campaign.id}, ${contacts.id}, ${campaign.channelId} from ${contacts}
        where ${audienceFilter(campaign.workspaceId, campaign.audience)} and ${consentFilter(category)}
        on conflict do nothing`);
      await tx.update(campaigns).set({ status: "running" }).where(eq(campaigns.id, id));
    });
  }
}

export function hourIn(timezone: string, now: Date) {
  return Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: timezone }).format(now));
}

export function insideHours(hour: number, from: number, to: number) {
  if (from === to) return true;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

/** عدد العملاء اللي بعتنا لهم قوالب في آخر 24 ساعة */
async function sentToday(workspaceId: string, now: Date) {
  const [row] = await db
    .select({ count: sql<number>`count(distinct ${recipients.contactId})::int` })
    .from(recipients)
    .innerJoin(campaigns, eq(campaigns.id, recipients.campaignId))
    .where(
      and(eq(campaigns.workspaceId, workspaceId), sql`${recipients.sentAt} > ${new Date(now.getTime() - 86_400_000)}`),
    );
  return row!.count;
}

const setWait = (campaign: Campaign, waitReason: string | null) =>
  campaign.waitReason === waitReason
    ? Promise.resolve()
    : db.update(campaigns).set({ waitReason }).where(eq(campaigns.id, campaign.id));

/** اللي اتحجز وما كملش (البرنامج وقف في النص) نتيجته مش معروفة، فما بيتعادش */
export async function releaseStuck(now = new Date()) {
  const stuck = await db
    .update(recipients)
    .set({ status: "failed", error: UNKNOWN_RESULT })
    .where(and(eq(recipients.status, "sending"), lt(recipients.claimedAt, new Date(now.getTime() - 120_000))))
    .returning({ messageId: recipients.messageId });
  const ids = stuck.flatMap((row) => row.messageId ?? []);
  if (ids.length)
    await db
      .update(messages)
      .set({ status: "failed", error: UNKNOWN_RESULT })
      .where(and(inArray(messages.id, ids), eq(messages.status, "pending")));
}

/** دورة إرسال واحدة لكل الأرقام. بترجع عدد الرسايل اللي اتحاول إرسالها */
export async function runCampaigns(now = new Date()) {
  const running = await db
    .select({ campaign: campaigns, channel: channels, template: templates, workspace: workspaces })
    .from(campaigns)
    .innerJoin(channels, eq(channels.id, campaigns.channelId))
    .innerJoin(templates, eq(templates.id, campaigns.templateId))
    .innerJoin(workspaces, eq(workspaces.id, campaigns.workspaceId))
    .where(eq(campaigns.status, "running"))
    .orderBy(asc(campaigns.startAt));

  // الحد اليومي مشترك بين أرقام الشركة، فكل شركة بتتعالج بالترتيب والشركات بالتوازي
  const byWorkspace = Map.groupBy(running, (row) => row.workspace.id);
  const counts = await Promise.all(
    [...byWorkspace.values()].map(async (rows) => {
      let sent = 0;
      let usedToday = await sentToday(rows[0]!.workspace.id, now);
      const speed = new Map<string, number>();
      for (const { campaign, channel, template, workspace } of rows) {
        const marketing = template.category.toUpperCase() === "MARKETING";
        if (marketing && !insideHours(hourIn(workspace.timezone, now), workspace.sendFromHour, workspace.sendToHour)) {
          await setWait(campaign, `بره ساعات الإرسال، والحملة هتكمل الساعة ${workspace.sendFromHour}:00`);
          continue;
        }
        const left = channel.dailyLimit === null ? Infinity : channel.dailyLimit - usedToday;
        if (left <= 0) {
          await setWait(campaign, WAIT_LIMIT);
          continue;
        }
        await setWait(campaign, null);
        const size = Math.min(speed.get(channel.id) ?? channel.perSecond, left);
        if (size <= 0) continue;
        const batch = await claim(campaign, size, now);
        speed.set(channel.id, size - batch.length);
        if (batch.length === 0) {
          await finishIfDone(campaign.id, now);
          continue;
        }
        const token = decrypt(channel.accessTokenEnc);
        const results = await Promise.all(batch.map((row) => sendOne(row, campaign, channel, template, token)));
        usedToday += results.filter(Boolean).length;
        sent += batch.length;
      }
      return sent;
    }),
  );
  return counts.reduce((sum, count) => sum + count, 0);
}

type Claimed = { id: string; contact_id: string; message_id: string | null; attempts: number };

async function claim(campaign: Campaign, size: number, now: Date) {
  const result = await db.execute<Claimed>(sql`
    update campaign_recipients set status = 'sending', claimed_at = ${now}
    where id in (
      select r.id from campaign_recipients r
      join campaigns c on c.id = r.campaign_id and c.status = 'running'
      where r.campaign_id = ${campaign.id} and r.status = 'queued' and r.next_attempt_at <= ${now}
      order by r.next_attempt_at limit ${size} for update of r skip locked
    )
    returning id, contact_id, message_id, attempts`);
  return result.rows;
}

async function finishIfDone(campaignId: string, now: Date) {
  await db
    .update(campaigns)
    .set({ status: "done", finishedAt: now, waitReason: null })
    .where(
      and(
        eq(campaigns.id, campaignId),
        eq(campaigns.status, "running"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(recipients)
            .where(and(eq(recipients.campaignId, campaignId), inArray(recipients.status, ["queued", "sending"]))),
        ),
      ),
    );
}

export const pauseCampaign = (campaignId: string, reason: string) =>
  db
    .update(campaigns)
    .set({ status: "paused", pauseReason: reason, waitReason: null })
    .where(and(eq(campaigns.id, campaignId), eq(campaigns.status, "running")));

/** true لو الرسالة ممكن تكون اتحسبت من الحد اليومي */
async function sendOne(row: Claimed, campaign: Campaign, channel: Channel, template: Template, token: string) {
  const settle = (values: Partial<typeof recipients.$inferInsert>) =>
    db.update(recipients).set(values).where(eq(recipients.id, row.id));

  const [contact] = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.id, row.contact_id), consentFilter(template.category)));
  if (!contact) {
    await settle({ status: "skipped", error: "العميل وقف الرسايل قبل ما دوره ييجي" });
    return false;
  }
  if (missingFields(inspectTemplate(template.category, template.components).fields, campaign.variables, contact).length) {
    await settle({ status: "skipped", error: "بيانات العميل ناقصة" });
    return false;
  }

  let messageId = row.message_id;
  if (!messageId) {
    const conversation = await ensureConversation(channel, contact.id);
    const rendered = renderTemplate(template.components, (key) => resolveValue(campaign.variables[key], contact));
    const [message] = await db
      .insert(messages)
      .values({
        workspaceId: campaign.workspaceId,
        conversationId: conversation.id,
        kind: "out",
        status: "pending",
        type: "template",
        body: [rendered.header?.text, rendered.body, rendered.footer].filter(Boolean).join("\n"),
      })
      .returning({ id: messages.id });
    messageId = message!.id;
    await settle({ messageId });
  }

  try {
    const wamid = await sendTemplate(token, channel.phoneNumberId, contact, messageId, {
      name: template.name,
      language: template.language,
      components: buildSendComponents(template.components, campaign.variables, contact),
    });
    await db
      .update(messages)
      .set({ wamid, status: sql`case when ${messages.status} = 'pending' then 'sent'::message_status else ${messages.status} end` })
      .where(eq(messages.id, messageId));
    // إشعار الحالة ممكن يوصل قبل الرد، فما نرجعش بالحالة لورا
    await db
      .update(recipients)
      .set({
        sentAt: new Date(),
        status: sql`case when ${recipients.status} = 'sending' then 'sent'::recipient_status else ${recipients.status} end`,
      })
      .where(eq(recipients.id, row.id));
    await db
      .update(conversations)
      .set({ lastMessageAt: new Date() })
      .where(and(eq(conversations.channelId, channel.id), eq(conversations.contactId, contact.id)));
    return true;
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    const fail = async (text: string) => {
      // لو إشعار الحالة سبقنا وأكد الإرسال، يبقى هو الصح
      await db
        .update(recipients)
        .set({ status: "failed", errorCode: error.code || null, error: text, sentAt: error.ambiguous ? new Date() : null })
        .where(and(eq(recipients.id, row.id), eq(recipients.status, "sending")));
      await db
        .update(messages)
        .set({ status: "failed", error: text })
        .where(and(eq(messages.id, messageId), eq(messages.status, "pending")));
    };
    if (error.ambiguous) {
      await fail(UNKNOWN_RESULT);
      return true;
    }
    const advice = error.httpStatus === 401 ? advise(190) : error.httpStatus === 0 ? advise(4) : advise(error.code, error.message);
    if (advice.action === "pause") {
      await settle({ status: "queued" });
      await pauseCampaign(campaign.id, advice.text);
      await db.update(channels).set({ lastError: advice.text }).where(eq(channels.id, channel.id));
    } else if (advice.action === "retry" && row.attempts + 1 < MAX_ATTEMPTS) {
      const delay = 5_000 * 2 ** row.attempts;
      await settle({ status: "queued", attempts: row.attempts + 1, nextAttemptAt: new Date(Date.now() + delay) });
    } else await fail(advice.text);
    return false;
  }
}

/** الفاشل بسبب مشكلة في الحساب أو القالب يرجع للطابور بعد حلها */
export async function requeueBlocked(campaignId: string, codes: number[]) {
  await db
    .update(recipients)
    .set({ status: "queued", messageId: null, attempts: 0, errorCode: null, error: null, sentAt: null, nextAttemptAt: new Date() })
    .where(
      and(
        eq(recipients.campaignId, campaignId),
        eq(recipients.status, "failed"),
        inArray(recipients.errorCode, codes),
        isNull(recipients.repliedAt),
      ),
    );
}
