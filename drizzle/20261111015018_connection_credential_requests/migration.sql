CREATE TABLE "system"."connection_credential_requests" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid(),
	"connection_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "connection_credential_requests_secretHash_unique" ON "system"."connection_credential_requests" ("secret_hash");--> statement-breakpoint
CREATE INDEX "connection_credential_requests_expiresAt_idx" ON "system"."connection_credential_requests" ("expires_at");--> statement-breakpoint
ALTER TABLE "system"."connection_credential_requests" ADD CONSTRAINT "connection_credential_requests_bVXGnHRYpiM4_fkey" FOREIGN KEY ("connection_id") REFERENCES "system"."connections"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "system"."connection_credential_requests" ADD CONSTRAINT "connection_credential_requests_created_by_user_id_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE SET NULL;