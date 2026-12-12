CREATE TABLE "hook_links" (
	"project_id" integer NOT NULL,
	"external_key" text NOT NULL,
	"card_id" integer,
	CONSTRAINT "hook_links_project_id_external_key_pk" PRIMARY KEY("project_id","external_key")
);
--> statement-breakpoint
CREATE TABLE "webhooks" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"generation" uuid DEFAULT gen_random_uuid() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "creation_tag" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "doing_schedule" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "review_schedule" integer;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "ssh_host" text;--> statement-breakpoint
ALTER TABLE "schedules" ADD COLUMN "docker_image" text;--> statement-breakpoint
ALTER TABLE "hook_links" ADD CONSTRAINT "hook_links_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hook_links" ADD CONSTRAINT "hook_links_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;