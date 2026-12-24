ALTER TABLE "system"."automation_runs" ADD COLUMN "owner_server" text;--> statement-breakpoint
ALTER TABLE "system"."automation_runs" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "automation_runs_automationId_status_idx" ON "system"."automation_runs" ("automation_id","status");