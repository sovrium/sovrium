ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "record_table" text;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "record_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "record_lock" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_approval_requests_record_idx" ON "system"."automation_approval_requests" ("record_table","record_id","status");