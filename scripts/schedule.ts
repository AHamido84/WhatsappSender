import "./env";
import { pool } from "@/db";
import { jobsToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";

/** على Supabase: قاعدة البيانات نفسها بتصحي الموقع كل ما يكون فيه شغل، فمش محتاجين برنامج دايم */
const url = appUrl();
if (!url.startsWith("https://")) throw new Error("APP_URL must be the public https address of the site");

const client = await pool().connect();
try {
  await client.query("begin");
  await client.query("create extension if not exists pg_cron");
  await client.query("create extension if not exists pg_net");

  for (const [name, value] of [["jobs_url", `${url}/api/jobs`], ["jobs_token", jobsToken()]] as const) {
    const { rows } = await client.query<{ id: string }>("select id from vault.secrets where name = $1", [name]);
    if (rows[0]) await client.query("select vault.update_secret($1::uuid, $2::text)", [rows[0].id, value]);
    else await client.query("select vault.create_secret($1::text, $2::text)", [value, name]);
  }

  await client.query("select cron.schedule('jobs', '10 seconds', $1)", [
    `select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_url'),
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jobs_token')),
       body := '{}'::jsonb
     ) where public.work_is_due()`,
  ]);
  // سجل المواعيد بيكبر كل 10 ثواني، ومساحة الخطة المجانية محدودة
  await client.query("select cron.schedule('jobs-log', '17 3 * * *', $1)", [
    "delete from cron.job_run_details where end_time < now() - interval '1 day'",
  ]);

  // Supabase بيفتح جداول public على الإنترنت بمفتاح عام. البرنامج مش بيستخدم ده، فبنقفله
  await client.query(`do $$
    declare item record;
    begin
      for item in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table public.%I enable row level security', item.tablename);
      end loop;
      revoke all on all tables in schema public from anon, authenticated;
      revoke all on all functions in schema public from public, anon, authenticated;
    end $$`);
  await client.query("commit");
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  client.release();
  await pool().end();
}
console.log(`Jobs will run through ${url}/api/jobs`);
