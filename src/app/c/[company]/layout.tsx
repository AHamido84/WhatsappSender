import { and, eq, gt, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { CompanyNav, CompanySwitch } from "@/components/nav";
import { Shell } from "@/components/shell";
import { db } from "@/db";
import { conversations } from "@/db/schema";
import { companiesOf, requireSession } from "@/server/auth";

export async function generateMetadata(): Promise<Metadata> {
  const { workspace } = await requireSession();
  return { title: { default: workspace.name, template: `%s | ${workspace.name}` } };
}

export default async function CompanyLayout({ children }: { children: React.ReactNode }) {
  const { user, workspace, role } = await requireSession();
  const [companies, [row]] = await Promise.all([
    companiesOf(user),
    db
      .select({ unread: sql<number>`count(*)::int` })
      .from(conversations)
      .where(and(eq(conversations.workspaceId, workspace.id), gt(conversations.unread, 0))),
  ]);
  const top =
    companies.length > 1 || user.owner ? (
      <CompanySwitch companies={companies.map((item) => ({ id: item.workspace.id, name: item.workspace.name }))} />
    ) : (
      <p className="truncate px-3 text-sm text-white/70">{workspace.name}</p>
    );
  return (
    // المفتاح بيمسح أي كلام مكتوب في الشاشة لما الشركة تتغير، علشان ما يتبعتش لعميل شركة تانية
    <Shell key={workspace.id} user={user.name} top={top} nav={<CompanyNav manager={role !== "agent"} unread={row!.unread} />}>
      {children}
    </Shell>
  );
}
