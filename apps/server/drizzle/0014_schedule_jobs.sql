ALTER TABLE "schedule_runs" ADD COLUMN "output" text;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD COLUMN "attempts" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD COLUMN "http_status" integer;--> statement-breakpoint
ALTER TABLE "schedule_runs" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "expect_status" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "timezone" text;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "timeout_minutes" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "retries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "overlap" text DEFAULT 'skip' NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "fail_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "schedule_runs_schedule" ON "schedule_runs" USING btree ("schedule_id","started_at");