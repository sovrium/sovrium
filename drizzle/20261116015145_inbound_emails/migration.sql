CREATE TABLE "system"."inbound_emails" (
	"id" text PRIMARY KEY,
	"automation_name" text NOT NULL,
	"source" text NOT NULL,
	"message_id" text NOT NULL,
	"thread_id" text NOT NULL,
	"from_address" text NOT NULL,
	"subject" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"run_id" text,
	"file_ids" jsonb DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX "inbound_emails_automation_message_idx" ON "system"."inbound_emails" ("automation_name","message_id");--> statement-breakpoint
CREATE INDEX "inbound_emails_automation_received_idx" ON "system"."inbound_emails" ("automation_name","received_at");--> statement-breakpoint
CREATE INDEX "inbound_emails_from_address_idx" ON "system"."inbound_emails" ("from_address");