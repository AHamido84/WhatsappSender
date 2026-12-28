import { and, eq, gt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/db";
import { loginAttempts, sessions, users, workspaces } from "@/db/schema";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/lib/crypto";

const COOKIE = "session";
const SESSION_MS = 14 * 86_400_000;
const MAX_ATTEMPTS = 8;

export type Session = { user: typeof users.$inferSelect; workspace: typeof workspaces.$inferSelect };
export type Role = Session["user"]["role"];

export async function startSession(userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: (process.env.APP_URL ?? "").startsWith("https://"),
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

export const currentSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const [row] = await db
    .select({ user: users, workspace: workspaces })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(workspaces, eq(workspaces.id, users.workspaceId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date()), eq(users.active, true)));
  return row ?? null;
});

export async function requireSession() {
  return (await currentSession()) ?? redirect("/login");
}

/** شاشات وعمليات الإدارة: المالك والمدير بس */
export async function requireManager() {
  const session = await requireSession();
  if (session.user.role === "agent") redirect("/inbox");
  return session;
}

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
