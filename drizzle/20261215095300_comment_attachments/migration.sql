CREATE TABLE "system"."record_comment_attachments" (
	"id" text PRIMARY KEY,
	"comment_id" text NOT NULL,
	"user_id" text NOT NULL,
	"storage_key" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"size" integer NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "record_comment_attachments_comment_idx" ON "system"."record_comment_attachments" ("comment_id","position");--> statement-breakpoint
CREATE INDEX "record_comment_attachments_user_idx" ON "system"."record_comment_attachments" ("user_id");--> statement-breakpoint
ALTER TABLE "system"."record_comment_attachments" ADD CONSTRAINT "record_comment_attachments_comment_id_record_comments_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "system"."record_comments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "system"."record_comment_attachments" ADD CONSTRAINT "record_comment_attachments_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;