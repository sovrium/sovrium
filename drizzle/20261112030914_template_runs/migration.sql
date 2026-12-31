CREATE TABLE "system"."template_runs" (
	"table_name" text NOT NULL,
	"template_name" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"record_id" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "template_runs_slot_unique" ON "system"."template_runs" ("table_name","template_name","scheduled_at");