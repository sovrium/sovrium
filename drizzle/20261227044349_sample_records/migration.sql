CREATE TABLE "system"."sample_records" (
	"kind" text NOT NULL,
	"table_name" text DEFAULT '' NOT NULL,
	"record_id" text NOT NULL,
	"email" text,
	"organization_id" text,
	"noted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "system"."record_comment_attachments" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "sample_records_entry_unique" ON "system"."sample_records" ("kind","table_name","record_id");--> statement-breakpoint
CREATE INDEX "sample_records_organization_idx" ON "system"."sample_records" ("organization_id");