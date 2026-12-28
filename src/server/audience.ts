import { and, eq, exists, inArray, ne, not, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { contacts, contactTags, recipients } from "@/db/schema";
import type { Audience, Outcome } from "@/lib/types";

const hasTag = (tagIds: string[]) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(contactTags)
      .where(and(eq(contactTags.contactId, contacts.id), inArray(contactTags.tagId, tagIds))),
  );

const outcomeFilter: Record<Outcome, SQL> = {
  read_no_reply: sql`${recipients.status} = 'read' and ${recipients.repliedAt} is null`,
  not_read: sql`${recipients.status} in ('sent', 'delivered') and ${recipients.repliedAt} is null`,
  replied: sql`${recipients.repliedAt} is not null`,
};

/** العملاء المقصودين قبل فلتر الموافقة */
export function audienceFilter(workspaceId: string, audience: Audience): SQL {
  const parts: (SQL | undefined)[] = [
    eq(contacts.workspaceId, workspaceId),
    or(sql`${contacts.phone} is not null`, sql`${contacts.waUserId} is not null`),
  ];
  if (audience.type === "tags") parts.push(audience.tagIds.length ? hasTag(audience.tagIds) : sql`false`);
  if ((audience.type === "all" || audience.type === "tags") && audience.attr)
    parts.push(sql`${contacts.attrs} ->> ${audience.attr.key} = ${audience.attr.value}`);
  if (audience.type === "contact") parts.push(eq(contacts.id, audience.contactId));
  if (audience.type === "campaign")
    parts.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(recipients)
          .where(
            and(
              eq(recipients.campaignId, audience.campaignId),
              eq(recipients.contactId, contacts.id),
              outcomeFilter[audience.outcome],
            ),
          ),
      ),
    );
  if (audience.excludeTagIds.length) parts.push(not(hasTag(audience.excludeTagIds)));
  return and(...parts)!;
}

/** التسويق للموافقين بس. باقي الأنواع لأي حد ما وقفش الرسايل */
export const consentFilter = (category: string) =>
  category.toUpperCase() === "MARKETING" ? eq(contacts.consent, "subscribed") : ne(contacts.consent, "opted_out");

export async function countAudience(workspaceId: string, audience: Audience, category: string) {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      allowed: sql<number>`(count(*) filter (where ${consentFilter(category)}))::int`,
    })
    .from(contacts)
    .where(audienceFilter(workspaceId, audience));
  return row!;
}
