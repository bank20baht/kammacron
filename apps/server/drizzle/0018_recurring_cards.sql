ALTER TABLE "projects" ADD COLUMN "job_limit" integer DEFAULT 16 NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "create_card" jsonb;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "backoff" text DEFAULT 'linear' NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "missed" text DEFAULT 'run-once' NOT NULL;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "suspend_after_failures" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "notify_after_failures" integer;