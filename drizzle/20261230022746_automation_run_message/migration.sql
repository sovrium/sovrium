ALTER TABLE "system"."automation_runs" ADD COLUMN "message_run_id" text;--> statement-breakpoint
CREATE INDEX "automation_runs_messageRunId_idx" ON "system"."automation_runs" ("message_run_id") WHERE message_run_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_runs_mail_rootRunId_idx" ON "system"."automation_runs" ("root_run_id") WHERE origin = 'mail';--> statement-breakpoint
CREATE INDEX "automation_runs_relayRun_idx" ON "system"."automation_runs" ((relay->>'run')) WHERE relay IS NOT NULL;--> statement-breakpoint
CREATE INDEX "inbound_emails_runId_idx" ON "system"."inbound_emails" ("run_id");