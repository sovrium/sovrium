CREATE TABLE "system"."organization_closures" (
	"organization_id" text PRIMARY KEY,
	"closed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP INDEX "system"."automation_state_automation_key_idx";--> statement-breakpoint
DROP INDEX "system"."calendar_feed_tokens_user_table_unique";--> statement-breakpoint
DROP INDEX "system"."form_clocks_user_form_unique";--> statement-breakpoint
DROP INDEX "system"."template_runs_slot_unique";--> statement-breakpoint
ALTER TABLE "auth"."api_key" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "auth"."device_code" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."activity_logs" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."_admin_search_index" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_activity_logs" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_chat_attachments" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_conversations" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_embeddings" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_tool_calls" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."ai_facts" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_runs" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_approval_requests" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_digest_buckets" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_state" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."calendar_feed_tokens" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."record_shares" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."user_favorites" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."user_recent_items" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."form_clocks" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."form_submissions" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."notifications" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."record_comments" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."signature_requests" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."file_storage_metadata" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."template_runs" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."user_access" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."webhook_deliveries" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."webhook_outbox" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."automation_state" ADD CONSTRAINT "automation_state_automation_key_organization_unique" UNIQUE NULLS NOT DISTINCT("automation_id","key","organization_id");--> statement-breakpoint
ALTER TABLE "system"."calendar_feed_tokens" ADD CONSTRAINT "calendar_feed_tokens_user_table_organization_unique" UNIQUE NULLS NOT DISTINCT("user_id","table_name","organization_id");--> statement-breakpoint
ALTER TABLE "system"."form_clocks" ADD CONSTRAINT "form_clocks_user_form_organization_unique" UNIQUE NULLS NOT DISTINCT("user_id","form_name","organization_id");--> statement-breakpoint
ALTER TABLE "system"."template_runs" ADD CONSTRAINT "template_runs_slot_organization_unique" UNIQUE NULLS NOT DISTINCT("table_name","template_name","scheduled_at","organization_id");--> statement-breakpoint
CREATE INDEX "apiKey_organizationId_idx" ON "auth"."api_key" ("organization_id") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "activity_logs_organization_created_at_idx" ON "system"."activity_logs" ("organization_id","created_at") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "ai_embeddings_organization_agent_idx" ON "system"."ai_embeddings" ("organization_id","agent_name") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_runs_organization_created_idx" ON "system"."automation_runs" ("organization_id","created_at") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_approval_requests_organization_status_idx" ON "system"."automation_approval_requests" ("organization_id","status") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_digest_buckets_key_organization_idx" ON "system"."automation_digest_buckets" ("digest_key","organization_id");--> statement-breakpoint
CREATE INDEX "form_submissions_organization_submitted_idx" ON "system"."form_submissions" ("organization_id","submitted_at") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "signature_requests_organization_created_idx" ON "system"."signature_requests" ("organization_id","created_at") WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "file_storage_metadata_organization_idx" ON "system"."file_storage_metadata" ("organization_id") WHERE organization_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "system"."organization_closures" ADD CONSTRAINT "organization_closures_organization_id_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE CASCADE;--> statement-breakpoint
-- Who belongs to which organisation, and whether it is closed, decide what a
-- caller may read: a write to either moves the identity stamp, at COMMIT.
CREATE CONSTRAINT TRIGGER "identity_stamp_auth_member" AFTER INSERT OR UPDATE OR DELETE ON "auth"."member" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_auth_member_truncate" AFTER TRUNCATE ON "auth"."member" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_system_organization_closures" AFTER INSERT OR UPDATE OR DELETE ON "system"."organization_closures" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_system_organization_closures_truncate" AFTER TRUNCATE ON "system"."organization_closures" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
