CREATE TABLE "system"."ai_member_usage" (
	"agent" text,
	"user_id" text,
	"period_start" timestamp with time zone,
	"tokens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_member_usage_pkey" PRIMARY KEY("agent","user_id","period_start")
);
--> statement-breakpoint
CREATE INDEX "ai_member_usage_user_id_idx" ON "system"."ai_member_usage" ("user_id");--> statement-breakpoint
ALTER TABLE "system"."ai_member_usage" ADD CONSTRAINT "ai_member_usage_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;