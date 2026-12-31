ALTER TABLE "system"."automation_runs" ADD COLUMN "failure_key" text;--> statement-breakpoint
ALTER TABLE "system"."automation_runs" ADD COLUMN "occurrences" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_runs_automationId_failureKey_idx" ON "system"."automation_runs" ("automation_id","failure_key");