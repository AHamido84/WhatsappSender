import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

const store = globalThis as unknown as { __pool?: Pool };

/** شهادة Supabase مش من جهة عامة: الاتصال مشفر دايمًا، وبيتأكد من هوية السيرفر لو DATABASE_CA موجود */
function tls(url: string) {
  const ca = process.env.DATABASE_CA;
  if (ca) return { ssl: { ca } };
  // من غير new URL: لو الرابط غلط رسالة الخطأ بتاعته بتطبع كلمة السر
  return /@[^/@]+\.supabase\.(com|co)(:\d+)?(\/|\?|$)/.test(url) ? { ssl: { rejectUnauthorized: false } } : {};
}

export function pool() {
  if (!store.__pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    store.__pool = new Pool({
      connectionString: url,
      // على الاستضافة السحابية بيشتغل نسخ كتير من البرنامج، وكل نسخة ليها اتصالاتها
      max: process.env.AWS_LAMBDA_FUNCTION_NAME ? 4 : 10,
      idleTimeoutMillis: 10_000,
      ...tls(url),
    });
    // اتصال مش مستخدم اتقفل من ناحية القاعدة: الـ Pool بيفتح غيره
    store.__pool.on("error", (error) => console.error("idle database connection closed", error.message));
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
