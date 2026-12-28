import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

const store = globalThis as unknown as { __pool?: Pool };

export function pool() {
  if (!store.__pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    store.__pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
  }
  return store.__pool;
}

let instance: Db | undefined;

/** الاتصال بيتفتح عند أول استخدام، علشان البناء ما يحتاجش قاعدة بيانات */
export const db: Db = new Proxy({} as Db, {
  get(_, key) {
    instance ??= drizzle(pool(), { schema });
    const value = Reflect.get(instance, key);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
