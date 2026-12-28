import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { leases } from "@/db/schema";

const untilSql = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;

/** بيحجز الشغل لمدة محددة. لو اللي حاجزه وقف فجأة، الحجز بيخلص لوحده */
export async function takeLease(name: string, seconds: number, holder: string = randomUUID()) {
  const rows = await db
    .insert(leases)
    .values({ name, holder, until: untilSql(seconds) })
    .onConflictDoUpdate({
      target: leases.name,
      set: { holder, until: untilSql(seconds) },
      setWhere: sql`${leases.until} <= now() or ${leases.holder} = ${holder}`,
    })
    .returning({ holder: leases.holder });
  return rows.length ? holder : null;
}

/** false يعني حد غيرنا شغال على نفس الحاجة. keep بيمد الحجز، وبيرجع false لو ضاع */
export async function withLease(name: string, seconds: number, work: (keep: () => Promise<boolean>) => Promise<unknown>) {
  const holder = await takeLease(name, seconds);
  if (!holder) return false;
  try {
    await work(async () => (await takeLease(name, seconds, holder)) !== null);
  } finally {
    await db.delete(leases).where(and(eq(leases.name, name), eq(leases.holder, holder)));
  }
  return true;
}
