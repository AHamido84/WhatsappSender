import { and, desc, eq } from "drizzle-orm";
import { Link } from "@/components/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { deleteContactAction, saveContactAction } from "@/app/actions";
import { ActionForm, ConfirmButton } from "@/components/form";
import { PageHead } from "@/components/page-head";
import { db } from "@/db";
import { campaigns, contacts, contactTags, conversations, recipients, tags } from "@/db/schema";
import { formatDate } from "@/lib/time";
import { requireSession } from "@/server/auth";

export const metadata = { title: "جهة اتصال" };

const RESULT: Record<string, string> = {
  queued: "في الطابور", sending: "بتتبعت", sent: "اتبعتت", delivered: "وصلت", read: "اتقرت", failed: "فشلت", skipped: "ما اتبعتتش",
};

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const { workspace, role } = await requireSession();
  const { id } = await params;
  const isNew = id === "new";
  if (!isNew && !z.uuid().safeParse(id).success) notFound();
  const [contact] = isNew
    ? []
    : await db.select().from(contacts).where(and(eq(contacts.id, id), eq(contacts.workspaceId, workspace.id)));
  if (!isNew && !contact) notFound();
  const [own, history, chats] = contact
    ? await Promise.all([
        db.select({ name: tags.name }).from(contactTags).innerJoin(tags, eq(tags.id, contactTags.tagId)).where(eq(contactTags.contactId, id)),
        db
          .select({ recipient: recipients, name: campaigns.name, campaignId: campaigns.id })
          .from(recipients)
          .innerJoin(campaigns, eq(campaigns.id, recipients.campaignId))
          .where(eq(recipients.contactId, id))
          .orderBy(desc(campaigns.createdAt))
          .limit(20),
        db.select().from(conversations).where(eq(conversations.contactId, id)).orderBy(desc(conversations.lastMessageAt)),
      ])
    : [[], [], []];
  const manager = role !== "agent";
  const attrs = [...Object.entries(contact?.attrs ?? {}), ["", ""], ["", ""]];

  return (
    <>
      <PageHead title={isNew ? "إضافة عميل" : contact!.name || "عميل من غير اسم"}>
        {chats[0] && <Link href={`/inbox?c=${chats[0].id}`} className="btn btn-quiet">افتح المحادثة</Link>}
        {contact && manager && <Link href={`/campaigns/new?contact=${contact.id}`} className="btn btn-main">ابعت له قالب</Link>}
      </PageHead>
      <div className="grid items-start gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="panel">
          <ActionForm action={saveContactAction} submit={isNew ? "إضافة العميل" : "حفظ التعديلات"}>
            <input type="hidden" name="id" value={contact?.id ?? ""} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label><span className="label">الاسم</span><input className="field" name="name" defaultValue={contact?.name} /></label>
              <label><span className="label">رقم الموبايل</span><input className="field" name="phone" dir="ltr" type="tel" defaultValue={contact?.phone ? `+${contact.phone}` : ""} /></label>
              <label><span className="label">الشركة</span><input className="field" name="company" defaultValue={contact?.company} /></label>
              <label>
                <span className="label">الموافقة على الرسايل التسويقية</span>
                <select className="field" name="consent" defaultValue={contact?.consent ?? "unknown"}>
                  <option value="unknown">غير معروف</option>
                  <option value="subscribed">موافق</option>
                  <option value="opted_out">وقف الرسايل</option>
                </select>
              </label>
            </div>
            {contact?.consentSource && (
              <p className="hint">آخر تحديث للموافقة: {contact.consentSource}{contact.consentAt && `، ${formatDate(contact.consentAt, workspace.timezone)}`}</p>
            )}
            <label className="block">
              <span className="label">الوسوم</span>
              <input className="field" name="tags" defaultValue={own.map((tag) => tag.name).join("، ")} placeholder="عميل جملة، القاهرة" />
              <span className="hint block">افصل بين الوسوم بفاصلة. بتختار العملاء بيها وقت الإرسال.</span>
            </label>
            <fieldset>
              <legend className="label">بيانات إضافية</legend>
              <div className="space-y-2">
                {attrs.map(([name, value], index) => (
                  <div key={index} className="grid grid-cols-2 gap-2">
                    <input className="field" name="attrName" defaultValue={name} placeholder="المدينة" aria-label="اسم الحقل" />
                    <input className="field" name="attrValue" defaultValue={value} placeholder="القاهرة" aria-label="القيمة" />
                  </div>
                ))}
              </div>
            </fieldset>
          </ActionForm>
        </section>
        {contact && (
          <div className="space-y-6">
            <section className="panel">
              <h2 className="mb-3">الحملات اللي وصلته</h2>
              {history.length === 0 && <p className="text-sm text-muted">لسه ما دخلش في أي حملة.</p>}
              <ul className="divide-y divide-line text-sm">
                {history.map(({ recipient, name, campaignId }) => (
                  <li key={recipient.id} className="flex justify-between gap-3 py-2.5">
                    {manager ? <Link href={`/campaigns/${campaignId}`} className="link truncate">{name}</Link> : <span className="truncate">{name}</span>}
                    <span className="shrink-0 text-muted">{recipient.repliedAt ? "رد" : RESULT[recipient.status]}</span>
                  </li>
                ))}
              </ul>
            </section>
            {manager && (
              <form action={deleteContactAction}>
                <input type="hidden" name="id" value={contact.id} />
                <ConfirmButton className="btn btn-risk" message="هيتمسح العميل ومحادثاته ونتايجه في الحملات نهائيًا.">مسح العميل</ConfirmButton>
              </form>
            )}
          </div>
        )}
      </div>
    </>
  );
}
