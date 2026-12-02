CREATE TABLE "auth"."api_key_tombstone" (
	"id" text PRIMARY KEY,
	"reference_id" text NOT NULL,
	"name" text,
	"start" text,
	"key_hash" text NOT NULL,
	"reason" text NOT NULL,
	"revoked_at" timestamp with time zone NOT NULL,
	"refused_count" integer DEFAULT 0 NOT NULL,
	"last_refused_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "apiKeyTombstone_referenceId_idx" ON "auth"."api_key_tombstone" ("reference_id");--> statement-breakpoint
CREATE INDEX "apiKeyTombstone_keyHash_idx" ON "auth"."api_key_tombstone" ("key_hash");--> statement-breakpoint
ALTER TABLE "auth"."api_key_tombstone" ADD CONSTRAINT "api_key_tombstone_reference_id_user_id_fkey" FOREIGN KEY ("reference_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;