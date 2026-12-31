CREATE TABLE "system"."automation_run_writes" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid(),
	"run_id" text NOT NULL,
	"seq" integer NOT NULL,
	"table_name" text NOT NULL,
	"record_id" text,
	"kind" text NOT NULL,
	"previous" text NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "automation_run_writes_run_seq_unique" ON "system"."automation_run_writes" ("run_id","seq");--> statement-breakpoint
CREATE INDEX "automation_run_writes_record_idx" ON "system"."automation_run_writes" ("table_name","record_id");--> statement-breakpoint
ALTER TABLE "system"."automation_run_writes" ADD CONSTRAINT "automation_run_writes_run_id_automation_runs_id_fkey" FOREIGN KEY ("run_id") REFERENCES "system"."automation_runs"("id") ON DELETE CASCADE;