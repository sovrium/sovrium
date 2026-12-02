ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "agent_run_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "origin" jsonb;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "execution" jsonb;--> statement-breakpoint
CREATE INDEX "automation_approval_requests_agentRunId_idx" ON "system"."automation_approval_requests" ("agent_run_id");--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD CONSTRAINT "automation_approval_requests_A9UiuY1w3Mub_fkey" FOREIGN KEY ("agent_run_id") REFERENCES "system"."automation_runs"("id") ON DELETE CASCADE;