ALTER TABLE "system"."automation_runs" ADD COLUMN "acted_as" text;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "reminders_sent" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "last_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "next_reminder_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "automation_approval_requests_status_nextReminderAt_idx" ON "system"."automation_approval_requests" ("status","next_reminder_at");--> statement-breakpoint
ALTER TABLE "system"."automation_runs" ADD CONSTRAINT "automation_runs_acted_as_user_id_fkey" FOREIGN KEY ("acted_as") REFERENCES "auth"."user"("id") ON DELETE SET NULL;