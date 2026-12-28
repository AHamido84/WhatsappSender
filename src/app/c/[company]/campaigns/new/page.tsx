import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Link } from "@/components/link";
import { z } from "zod";
import { Empty, PageHead } from "@/components/page-head";
import { db } from "@/db";
import { campaigns, channels, contacts, tags, templates } from "@/db/schema";
import { inspectTemplate } from "@/lib/template";
import { requireManager } from "@/server/auth";
import { CampaignBuilder } from "./builder";

export const metadata = { title: "حملة جديدة" };

const idParam = z.uuid().optional().catch(undefined);

export default async function NewCampaignPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { workspace } = await requireManager();
  const query = await searchParams;
  const contactId = idParam.parse(query.contact);
  const [linked, approved, tagList, past, attrs, [contact], [sample]] = await Promise.all([
    db.select().from(channels).where(eq(channels.workspaceId, workspace.id)).orderBy(asc(channels.createdAt)),
    db.select().from(templates).where(and(eq(templates.workspaceId, workspace.id), eq(templates.status, "APPROVED"))).orderBy(asc(templates.name)),
    db
      .select({ id: tags.id, name: tags.name, count: sql<number>`(select count(*)::int from contact_tags ct where ct.tag_id = ${tags.id})` })
      .from(tags)
      .where(eq(tags.workspaceId, workspace.id))
      .orderBy(asc(tags.name)),
    db.select({ id: campaigns.id, name: campaigns.name }).from(campaigns).where(eq(campaigns.workspaceId, workspace.id)).orderBy(desc(campaigns.createdAt)).limit(50),
    // القيم المتاحة لكل حقل إضافي، علشان المستخدم يختار بدل ما يكتب
    db.execute<{ key: string; values: string[] }>(sql`
      select key, (array_agg(value order by uses desc, value))[1:100] as values
      from (
        select a.key, a.value, count(*) as uses from contacts c, jsonb_each_text(c.attrs) a
        where c.workspace_id = ${workspace.id} group by a.key, a.value
      ) used group by key order by key limit 50`),
    contactId ? db.select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.workspaceId, workspace.id))) : [],
    db.select().from(contacts).where(and(eq(contacts.workspaceId, workspace.id), sql`${contacts.name} <> ''`)).orderBy(desc(contacts.createdAt)).limit(1),
  ]);
  const usable = approved.filter((template) => !inspectTemplate(template.category, template.components).unsupported);
  if (!linked.length || !usable.length)
    return (
      <>
        <PageHead title="حملة جديدة" />
        <Empty title={linked.length ? "مفيش قالب معتمد ينفع للإرسال" : "اربط رقم واتساب الأول"}>
          <Link href={linked.length ? "/templates" : "/settings"} className="link">{linked.length ? "افتح القوالب" : "افتح الإعدادات"}</Link>
        </Empty>
      </>
    );
  const person = contact ?? sample;
  return (
    <>
      <PageHead title={contact ? `رسالة إلى ${contact.name || `+${contact.phone}`}` : "حملة جديدة"} />
      <CampaignBuilder
        channels={linked.map(({ id, wabaId, displayPhone, verifiedName, dailyLimit }) => ({ id, wabaId, displayPhone, verifiedName, dailyLimit }))}
        templates={usable.map(({ id, wabaId, name, language, category, components }) => ({ id, wabaId, name, language, category, components }))}
        tags={tagList}
        attributes={attrs.rows}
        past={past}
        contact={contact ? { id: contact.id, name: contact.name || `+${contact.phone}` } : null}
        sample={person ? { name: person.name, phone: person.phone, company: person.company, attrs: person.attrs } : { name: "منى", phone: "201001234567", company: "", attrs: {} }}
        initialTemplate={idParam.parse(query.template)}
        initialCampaign={idParam.parse(query.from)}
        prices={{ marketing: workspace.marketingPrice, utility: workspace.utilityPrice }}
        timezone={workspace.timezone}
        hours={[workspace.sendFromHour, workspace.sendToHour]}
      />
    </>
  );
}
