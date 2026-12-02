CREATE TABLE "system"."audit_log" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"action" text NOT NULL,
	"actor_id" text,
	"actor_type" text NOT NULL,
	"actor_role" text NOT NULL,
	"actor_email" text,
	"resource_type" text NOT NULL,
	"resource_id" text NOT NULL,
	"resource_name" text,
	"severity" text NOT NULL,
	"result" text NOT NULL,
	"transport" text DEFAULT 'api' NOT NULL,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "system"."audit_log" ("action");--> statement-breakpoint
CREATE INDEX "audit_log_actor_id_idx" ON "system"."audit_log" ("actor_id");--> statement-breakpoint
CREATE INDEX "audit_log_created_at_idx" ON "system"."audit_log" ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_severity_idx" ON "system"."audit_log" ("severity");--> statement-breakpoint
CREATE INDEX "audit_log_result_idx" ON "system"."audit_log" ("result");--> statement-breakpoint
CREATE INDEX "audit_log_resource_type_idx" ON "system"."audit_log" ("resource_type");--> statement-breakpoint
CREATE INDEX "audit_log_transport_idx" ON "system"."audit_log" ("transport");--> statement-breakpoint
ALTER TABLE "system"."audit_log" ADD CONSTRAINT "audit_log_actor_id_user_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "auth"."user"("id") ON DELETE SET NULL;--> statement-breakpoint
-- The trail used to be kept in "public"."audit_log", a name an app may give a
-- table of its own. Its entries are carried across and the old table dropped
-- ONLY when the table found there is the trail itself, told by its shape: an
-- ordinary table holding exactly the trail's fourteen columns, its "id" a
-- text. Any other "public"."audit_log" is a table the app declared (and took
-- the name with, on a version that let it): it is the app's, and it is left
-- as it stands. The entries such an instance failed to write were never
-- stored, so there is nothing to carry and the trail starts empty here.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'audit_log')
		AND (
			SELECT count(*) = 14
				AND count(*) FILTER (WHERE column_name IN ('id', 'created_at', 'action', 'actor_id', 'actor_type', 'actor_role', 'actor_email', 'resource_type', 'resource_id', 'resource_name', 'severity', 'result', 'transport', 'metadata')) = 14
				AND bool_or(column_name = 'id' AND data_type = 'text')
			FROM information_schema.columns
			WHERE table_schema = 'public' AND table_name = 'audit_log'
		)
	THEN
		INSERT INTO "system"."audit_log" ("id", "created_at", "action", "actor_id", "actor_type", "actor_role", "actor_email", "resource_type", "resource_id", "resource_name", "severity", "result", "transport", "metadata")
		SELECT "id", "created_at", "action", "actor_id", "actor_type", "actor_role", "actor_email", "resource_type", "resource_id", "resource_name", "severity", "result", "transport", "metadata" FROM "public"."audit_log";
		DROP TABLE "public"."audit_log";
	END IF;
END $$;
