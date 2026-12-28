import { and, asc, desc, eq, isNotNull, isNull, type SQL } from "drizzle-orm";
import Link from "next/link";
import { z } from "zod";
import { updateConversationAction } from "@/app/actions";
import { LiveRefresh, MarkRead, ScrollToEnd } from "@/components/live";
import { ConsentBadge, Ticks } from "@/components/status";
import { db } from "@/db";
import { channels, contacts, contactTags, conversations, messages, quickReplies, tags, users } from "@/db/schema";
import { formatPhone } from "@/lib/phone";
import { formatDate, formatTime } from "@/lib/time";
import { requireSession } from "@/server/auth";
import { windowEnd } from "@/server/conversations";
import { Assign, Composer } from "./composer";

export const metadata = { title: "المحادثات" };

const FILTERS = [
  ["open", "المفتوحة"],
  ["mine", "بتاعتي"],
  ["unassigned", "من غير مسؤول"],
  ["closed", "المقفولة"],
] as const;
const search = z.object({
  c: z.uuid().optional().catch(undefined),
  f: z.enum(["open", "mine", "unassigned", "closed"]).catch("open"),
});

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const { workspace, user } = await requireSession();
  const { c, f } = search.parse(await searchParams);
  const filters: Record<typeof f, SQL | undefined> = {
    open: eq(conversations.open, true),
    mine: and(eq(conversations.open, true), eq(conversations.assignedTo, user.id)),
    unassigned: and(eq(conversations.open, true), isNull(conversations.assignedTo)),
    closed: eq(conversations.open, false),
  };
  const [list, [current], team, ready] = await Promise.all([
    // اللي ما ردش على حملة مالوش محادثة هنا، علشان الصندوق يفضل للناس اللي بتتكلم بس
    db
      .select({ conversation: conversations, contact: contacts, owner: users.name })
      .from(conversations)
      .innerJoin(contacts, eq(contacts.id, conversations.contactId))
      .leftJoin(users, eq(users.id, conversations.assignedTo))
      .where(and(eq(conversations.workspaceId, workspace.id), isNotNull(conversations.lastInboundAt), filters[f]))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(100),
    c
      ? db
          .select({ conversation: conversations, contact: contacts, channel: channels.displayPhone })
          .from(conversations)
          .innerJoin(contacts, eq(contacts.id, conversations.contactId))
          .innerJoin(channels, eq(channels.id, conversations.channelId))
          .where(and(eq(conversations.id, c), eq(conversations.workspaceId, workspace.id)))
      : [],
    db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.workspaceId, workspace.id), eq(users.active, true))),
    db.select().from(quickReplies).where(eq(quickReplies.workspaceId, workspace.id)).orderBy(asc(quickReplies.title)),
  ]);
  const nameOf = (contact: typeof contacts.$inferSelect) =>
    contact.name || (contact.phone ? formatPhone(contact.phone) : contact.username ? `@${contact.username}` : "عميل رقمه مخفي");

  return (
    <div className="grid h-[calc(100dvh-9rem)] overflow-hidden rounded-xl border border-line bg-surface lg:h-[calc(100dvh-4rem)] lg:grid-cols-[20rem_1fr]">
      <LiveRefresh seconds={4} />
      <section className={`min-h-0 flex-col border-line lg:flex lg:border-e ${current ? "hidden" : "flex"}`}>
        <div className="border-b border-line p-3">
          <h1 className="mb-3 text-lg">المحادثات</h1>
          <nav className="flex flex-wrap gap-1 text-xs" aria-label="تصفية المحادثات">
            {FILTERS.map(([key, label]) => (
              <Link key={key} href={`/inbox?f=${key}`} aria-current={f === key ? "true" : undefined} className={`flex min-h-8 items-center rounded-md px-2.5 ${f === key ? "bg-petrol text-white" : "text-muted hover:bg-petrol-soft"}`}>{label}</Link>
            ))}
          </nav>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {list.length === 0 && <li className="p-6 text-center text-sm leading-6 text-muted">مفيش محادثات هنا. أول ما عميل يرد أو يبعت، محادثته هتظهر.</li>}
          {list.map(({ conversation, contact, owner }) => (
            <li key={conversation.id} className="border-b border-line/70">
              <Link href={`/inbox?f=${f}&c=${conversation.id}`} className={`block px-4 py-3 text-sm ${conversation.id === c ? "bg-petrol-soft" : "hover:bg-canvas"}`}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate ${conversation.unread ? "font-semibold" : "font-medium"}`}>{nameOf(contact)}</span>
                  <span className="shrink-0 text-xs text-muted">{formatDate(conversation.lastMessageAt, workspace.timezone)}</span>
                </span>
                <span className="mt-1 flex items-center justify-between gap-2">
                  <span className="truncate text-muted">{conversation.preview}</span>
                  {conversation.unread > 0 && <span className="shrink-0 rounded-full bg-mango px-2 text-xs font-semibold leading-5">{conversation.unread}</span>}
                </span>
                {owner && <span className="mt-1 block text-xs text-muted">مع {owner}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      {current ? (
        <Thread {...current} back={`/inbox?f=${f}`} name={nameOf(current.contact)} zone={workspace.timezone} team={team} ready={ready} manager={user.role !== "agent"} />
      ) : (
        <div className="hidden place-items-center bg-canvas p-8 text-sm text-muted lg:grid">اختار محادثة علشان ترد على العميل.</div>
      )}
    </div>
  );
}

type ThreadProps = {
  conversation: typeof conversations.$inferSelect;
  contact: typeof contacts.$inferSelect;
  channel: string;
  back: string;
  name: string;
  zone: string;
  team: { id: string; name: string }[];
  ready: { id: string; title: string; body: string }[];
  manager: boolean;
};

async function Thread({ conversation, contact, channel, back, name, zone, team, ready, manager }: ThreadProps) {
  const [latest, labels] = await Promise.all([
    db
      .select({ message: messages, author: users.name })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.sentBy))
      .where(eq(messages.conversationId, conversation.id))
      .orderBy(desc(messages.createdAt))
      .limit(200),
    db.select({ name: tags.name }).from(contactTags).innerJoin(tags, eq(tags.id, contactTags.tagId)).where(eq(contactTags.contactId, contact.id)),
  ]);
  const thread = latest.reverse();
  const end = windowEnd(conversation.lastInboundAt);
  const windowOpen = end !== null && end > new Date();
  return (
    <section className="flex min-h-0 flex-col">
      <MarkRead id={conversation.id} unread={conversation.unread} />
      <ScrollToEnd count={thread.length} />
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link href={back} className="btn btn-quiet px-3 lg:hidden">رجوع</Link>
          <div className="min-w-0">
            <Link href={`/contacts/${contact.id}`} className="font-display font-semibold hover:underline">{name}</Link>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
              <ConsentBadge consent={contact.consent} />
              {labels.map((label) => <span key={label.name} className="chip">{label.name}</span>)}
              <span>على <bdi dir="ltr">{channel}</bdi></span>
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Assign id={conversation.id} assignedTo={conversation.assignedTo ?? ""} team={team} />
          <form action={updateConversationAction}>
            <input type="hidden" name="id" value={conversation.id} />
            <button className="btn btn-quiet" name="open" value={String(!conversation.open)}>{conversation.open ? "قفل المحادثة" : "فتح المحادثة"}</button>
          </form>
        </div>
      </header>
      <div id="thread" className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-canvas p-4">
        {thread.map(({ message, author }) => (
          <div key={message.id} className={`flex ${message.kind === "in" ? "justify-start" : "justify-end"}`}>
            <div
              className={`max-w-[85%] rounded-xl px-3 py-2 text-sm leading-6 sm:max-w-[65%] ${
                message.kind === "in" ? "rounded-ss-sm bg-surface" : message.kind === "note" ? "border border-dashed border-mango bg-mango-soft" : "rounded-se-sm bg-bubble"
              }`}
            >
              {message.kind === "note" && <p className="text-xs font-medium text-muted">ملاحظة للفريق بس</p>}
              {message.mediaId && <Media id={message.id} type={message.type} />}
              <p className="whitespace-pre-wrap break-words" dir="auto">{message.body}</p>
              <p className="flex items-center justify-end gap-1.5 text-xs text-muted">
                {author && <span>{author}</span>}
                {formatTime(message.createdAt, zone)}
                {message.kind === "out" && <Ticks status={message.status} />}
              </p>
              {message.error && <p className="mt-1 text-xs text-brick">{message.error}</p>}
            </div>
          </div>
        ))}
      </div>
      <Composer key={conversation.id} id={conversation.id} windowOpen={windowOpen} windowText={windowOpen ? `الرد الحر متاح لحد ${formatDate(end, zone)}` : ""} ready={ready} templateHref={manager ? `/campaigns/new?contact=${contact.id}` : null} />
    </section>
  );
}

function Media({ id, type }: { id: string; type: string }) {
  const src = `/api/media/${id}`;
  if (type === "image" || type === "sticker")
    // eslint-disable-next-line @next/next/no-img-element -- الصورة محمية وبتيجي من ميتا مباشرة
    return <img src={src} alt="صورة من العميل" className="mb-1 max-h-72 rounded-lg" loading="lazy" />;
  if (type === "audio") return <audio src={src} controls preload="none" className="mb-1 max-w-full" />;
  if (type === "video") return <video src={src} controls preload="none" className="mb-1 max-h-72 rounded-lg" />;
  return <a href={src} className="link">تحميل الملف</a>;
}
