ALTER TABLE "system"."automation_approval_tables" ADD COLUMN "freeze_scope" text DEFAULT '' NOT NULL;--> statement-breakpoint
DROP INDEX "system"."automation_approval_tables_freeze_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "automation_approval_tables_freeze_idx" ON "system"."automation_approval_tables" ("table_name","freeze_scope") WHERE freezing = true;