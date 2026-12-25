ALTER TABLE "schedule_runs" ADD COLUMN "schedule_name" text;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD COLUMN "kind" text;--> statement-breakpoint
-- The runs already kept: the name is the schedule's as it is today, all there is to go by. What ran
-- is read from the run first (only a URL has a status, only a command an exit code without one),
-- and from the schedule for one that left neither.
UPDATE "schedule_runs" AS r SET
	"schedule_name" = s."name",
	"kind" = CASE
		WHEN r."http_status" IS NOT NULL THEN 'url'
		WHEN r."exit_code" IS NOT NULL THEN 'command'
		WHEN s."create_card" IS NOT NULL THEN 'card'
		WHEN s."url" IS NOT NULL THEN 'url'
		ELSE 'command'
	END
FROM "schedules" AS s WHERE s."id" = r."schedule_id";--> statement-breakpoint
ALTER TABLE "schedule_runs" ALTER COLUMN "schedule_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_runs" ALTER COLUMN "kind" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "schedule_runs_running" ON "schedule_runs" USING btree ("schedule_id") WHERE "schedule_runs"."status" = 'running';
