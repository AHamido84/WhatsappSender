import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { loginAttempts, memberships, sessions, users, workspaces } from "@/db/schema";
import { COMPANY_HEADER } from "@/lib/company";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/lib/crypto";
import { appUrl } from "@/lib/env";

const COOKIE = "session";
const SESSION_MS = 14 * 86_400_000;
const MAX_ATTEMPTS = 8;

export type User = typeof users.$inferSelect;
export type Role = "owner" | "admin" | "agent";
export type Company = { workspace: typeof workspaces.$inferSelect; role: Role };
/** base هو أول رابط الشركة المفتوحة */
export type Session = Company & { user: User; base: string };

export async function startSession(userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl().startsWith("https://"),
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
  jar.delete(COOKIE);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)));
  return row?.user ?? null;
});

export async function requireUser() {
  return (await currentUser()) ?? redirect("/login");
}

/** الفريق وإضافة الشركات: المالك بس */
export async function requireOwner() {
  const user = await requireUser();
  if (!user.owner) redirect("/");
  return user;
}

/** الشركات اللي المستخدم يقدر يدخلها، وصلاحيته في كل واحدة. ده المكان الوحيد اللي بيحدد مين يشوف إيه */
export async function companiesOf(user: User, workspaceId?: string): Promise<Company[]> {
  const rows = await db
    .select({ workspace: workspaces, role: memberships.role })
    .from(workspaces)
    .leftJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.userId, user.id)))
    .where(
      and(
        workspaceId ? eq(workspaces.id, workspaceId) : undefined,
        user.owner ? undefined : eq(memberships.userId, user.id),
      ),
    )
    .orderBy(asc(workspaces.name));
  return rows.map(({ workspace, role }) => ({ workspace, role: user.owner ? "owner" : role! }));
}

/** الشركة المفتوحة بتيجي من رابط الصفحة، فكل تبويب في المتصفح بيفضل على شركته */
export const requireSession = cache(async (): Promise<Session> => {
  const user = await requireUser();
  const id = (await headers()).get(COMPANY_HEADER);
  const [company] = id ? await companiesOf(user, id) : [];
  if (!company) redirect("/");
  return { ...company, user, base: `/c/${company.workspace.id}` };
});

/** شاشات وعمليات الإدارة: المالك ومدير الشركة بس */
export async function requireManager() {
  const session = await requireSession();
  if (session.role === "agent") redirect(`${session.base}/inbox`);
  return session;
}

/** اللي ينفع يستلم محادثات الشركة */
export const teamOf = (workspaceId: string) =>
  db
    .select({ id: users.id, name: users.name, email: users.email, owner: users.owner, role: memberships.role })
    .from(users)
    .leftJoin(memberships, and(eq(memberships.userId, users.id), eq(memberships.workspaceId, workspaceId)))
    .where(and(eq(users.active, true), or(eq(users.owner, true), eq(memberships.workspaceId, workspaceId))))
    .orderBy(asc(users.createdAt));

// بنحسب التشفير حتى لو الإيميل مش موجود، علشان وقت الرد ما يكشفش الإيميلات المسجلة
const decoy = hashPassword(randomToken());

export async function checkLogin(email: string, password: string) {
  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.email, email), gt(loginAttempts.createdAt, new Date(Date.now() - 15 * 60_000))));
  if (recent!.count >= MAX_ATTEMPTS) return { error: "محاولات كتير غلط. استنى ربع ساعة وجرب تاني" };
  const [user] = await db.select().from(users).where(and(eq(users.email, email), eq(users.active, true)));
  const valid = await verifyPassword(password, user?.passwordHash ?? (await decoy));
  if (!user || !valid) {
    await db.insert(loginAttempts).values({ email });
    return { error: "الإيميل أو كلمة السر غلط" };
  }
  await db.delete(loginAttempts).where(eq(loginAttempts.email, email));
  return { userId: user.id };
}
