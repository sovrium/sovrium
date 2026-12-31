CREATE TABLE "system"."record_shares" (
	"id" text PRIMARY KEY,
	"table_name" text NOT NULL,
	"record_id" text NOT NULL,
	"recipient_user_id" text,
	"recipient_group" text,
	"level" text NOT NULL,
	"shared_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "record_shares_one_recipient_check" CHECK (("recipient_user_id" IS NULL) <> ("recipient_group" IS NULL)),
	CONSTRAINT "record_shares_level_check" CHECK ("level" IN ('view', 'comment', 'edit', 'full'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "record_shares_user_uidx" ON "system"."record_shares" ("table_name","record_id","recipient_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "record_shares_group_uidx" ON "system"."record_shares" ("table_name","record_id","recipient_group");--> statement-breakpoint
CREATE INDEX "record_shares_recipient_user_idx" ON "system"."record_shares" ("recipient_user_id");--> statement-breakpoint
CREATE INDEX "record_shares_shared_by_idx" ON "system"."record_shares" ("shared_by");--> statement-breakpoint
ALTER TABLE "system"."record_shares" ADD CONSTRAINT "record_shares_recipient_user_id_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "system"."record_shares" ADD CONSTRAINT "record_shares_shared_by_user_id_fkey" FOREIGN KEY ("shared_by") REFERENCES "auth"."user"("id") ON DELETE CASCADE;