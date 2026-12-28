import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/** الاختبارات بتمسح قاعدة البيانات، فلازم اسمها ينتهي بـ _test */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/whatsapp_sender_test";
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL must point to a database whose name ends with _test");
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = "11".repeat(32);
  const pool = new Pool({ connectionString: url });
  await pool.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public");
  await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
  await pool.end();
}
