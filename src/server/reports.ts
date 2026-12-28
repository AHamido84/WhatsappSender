import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { campaigns, recipients, templates } from "@/db/schema";
import type { Totals } from "@/components/status";

export const NO_TOTALS: Totals = { total: 0, queued: 0, sent: 0, delivered: 0, read: 0, replied: 0, failed: 0, skipped: 0 };

const n = (condition: SQL) => sql<number>`(count(*) filter (where ${condition}))::int`;
const silent = sql`${recipients.repliedAt} is null`;

const totals = {
  total: sql<number>`count(*)::int`,
  queued: n(sql`${recipients.status} in ('queued', 'sending')`),
  sent: n(sql`${recipients.status} = 'sent' and ${silent}`),
  delivered: n(sql`${recipients.status} = 'delivered' and ${silent}`),
  read: n(sql`${recipients.status} = 'read' and ${silent}`),
  replied: n(sql`${recipients.repliedAt} is not null`),
  failed: n(sql`${recipients.status} = 'failed' and ${silent}`),
  skipped: n(sql`${recipients.status} = 'skipped'`),
};

export async function campaignTotals(ids: string[]) {
  if (!ids.length) return new Map<string, Totals>();
  const rows = await db
    .select({ id: recipients.campaignId, ...totals })
    .from(recipients)
    .where(inArray(recipients.campaignId, ids))
    .groupBy(recipients.campaignId);
  return new Map(rows.map(({ id, ...row }) => [id, row]));
}

export async function workspaceTotals(workspaceId: string) {
  const [row] = await db
    .select(totals)
    .from(recipients)
    .innerJoin(campaigns, eq(campaigns.id, recipients.campaignId))
    .where(and(eq(campaigns.workspaceId, workspaceId), sql`${recipients.status} in ('sent', 'delivered', 'read', 'failed') and coalesce(${recipients.sentAt}, ${recipients.claimedAt}) > now() - interval '30 days'`));
  return row!;
}

export async function listCampaigns(workspaceId: string, limit: number) {
  const rows = await db
    .select({ campaign: campaigns, template: templates.name })
    .from(campaigns)
    .innerJoin(templates, eq(templates.id, campaigns.templateId))
    .where(eq(campaigns.workspaceId, workspaceId))
    .orderBy(desc(campaigns.createdAt))
    .limit(limit);
  const byId = await campaignTotals(rows.map((row) => row.campaign.id));
  return rows.map((row) => ({ ...row, totals: byId.get(row.campaign.id) ?? NO_TOTALS }));
}
