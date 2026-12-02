CREATE TABLE "system"."automation_approval_votes" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" text NOT NULL,
	"user_id" text,
	"decision" text,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "required_approvals" integer;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "electorate_size" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "automation_approval_votes_requestId_userId_idx" ON "system"."automation_approval_votes" ("request_id","user_id");--> statement-breakpoint
ALTER TABLE "system"."automation_approval_votes" ADD CONSTRAINT "automation_approval_votes_JapgQmyfOXlc_fkey" FOREIGN KEY ("request_id") REFERENCES "system"."automation_approval_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_votes" ADD CONSTRAINT "automation_approval_votes_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE SET NULL;