CREATE TABLE "system"."automation_approval_tables" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" text NOT NULL,
	"position" integer NOT NULL,
	"table_name" text NOT NULL,
	"lock" boolean DEFAULT false NOT NULL,
	"freezing" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "automation_approval_tables_requestId_position_idx" ON "system"."automation_approval_tables" ("request_id","position");--> statement-breakpoint
CREATE INDEX "automation_approval_tables_tableName_idx" ON "system"."automation_approval_tables" ("table_name","lock");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_approval_tables_freeze_idx" ON "system"."automation_approval_tables" ("table_name") WHERE freezing = true;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_tables" ADD CONSTRAINT "automation_approval_tables_ZU8kR0U4nfbS_fkey" FOREIGN KEY ("request_id") REFERENCES "system"."automation_approval_requests"("id") ON DELETE CASCADE;