CREATE TABLE "leases" (
	"name" text PRIMARY KEY NOT NULL,
	"holder" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- فيه شغل مستني؟ على الاستضافة المجانية الموقع بيتنادى بس لما الإجابة تبقى نعم.
-- الحملة اللي مستنية ساعات الإرسال أو الحد اليومي بتتراجع كل 5 دقايق بدل كل مرة.
CREATE FUNCTION "work_is_due"("at" timestamp with time zone DEFAULT now()) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  select
    exists (select 1 from webhook_events where processed_at is null and next_attempt_at <= at)
    or exists (select 1 from syncs where active and next_run_at <= at)
    or not exists (select 1 from leases where name = 'maintenance' and until > at)
    or (
      not exists (select 1 from leases where name = 'campaigns' and until > at)
      and exists (
        select 1 from campaigns
        where (status = 'scheduled' and start_at <= at)
          or (status = 'running' and (
            wait_reason is null
            or (extract(minute from at)::int % 5 = 0 and extract(second from at) < 10)
          ))
      )
    )
$$;
