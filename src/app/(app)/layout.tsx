import { and, eq, gt, sql } from "drizzle-orm";
import { logoutAction } from "@/app/actions";
import { Nav } from "@/components/nav";
import { db } from "@/db";
import { conversations } from "@/db/schema";
import { requireSession } from "@/server/auth";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace } = await requireSession();
  const [row] = await db
    .select({ unread: sql<number>`count(*)::int` })
    .from(conversations)
    .where(and(eq(conversations.workspaceId, workspace.id), gt(conversations.unread, 0)));
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="flex flex-col gap-3 bg-petrol-deep p-3 text-white lg:sticky lg:top-0 lg:h-dvh lg:gap-6 lg:p-4">
        <div className="flex items-baseline justify-between gap-3 px-3 lg:block lg:pt-2">
          <p className="font-display text-xl font-bold">مرسال</p>
          <p className="truncate text-sm text-white/70">{workspace.name}</p>
        </div>
        <Nav manager={user.role !== "agent"} unread={row!.unread} />
        <form action={logoutAction} className="hidden px-3 text-sm lg:mt-auto lg:block">
          <p className="text-white/90">{user.name}</p>
          <button className="min-h-8 text-white/65 hover:text-white">تسجيل خروج</button>
        </form>
      </aside>
      <main className="min-w-0 p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
