CREATE TABLE "auth"."invite_link_invitation" (
	"user_id" text PRIMARY KEY,
	"link_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."invite_link" (
	"id" text PRIMARY KEY,
	"secret_hash" text NOT NULL UNIQUE,
	"creator_id" text NOT NULL,
	"role" text NOT NULL,
	"max_uses" integer,
	"uses" integer DEFAULT 0 NOT NULL,
	"allowed_email_domains" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "invite_link_creator_id_idx" ON "auth"."invite_link" ("creator_id");--> statement-breakpoint
CREATE INDEX "invite_link_expires_at_idx" ON "auth"."invite_link" ("expires_at");--> statement-breakpoint
ALTER TABLE "auth"."invite_link_invitation" ADD CONSTRAINT "invite_link_invitation_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth"."invite_link" ADD CONSTRAINT "invite_link_creator_id_user_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;