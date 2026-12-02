CREATE TABLE "system"."booking_links" (
	"digest" text PRIMARY KEY,
	"form_name" text NOT NULL,
	"question" text NOT NULL,
	"table_name" text NOT NULL,
	"record_id" text NOT NULL,
	"language" text,
	"moves" integer DEFAULT 0 NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "booking_links_record_idx" ON "system"."booking_links" ("table_name","record_id");--> statement-breakpoint
CREATE INDEX "booking_links_starts_at_idx" ON "system"."booking_links" ("starts_at");