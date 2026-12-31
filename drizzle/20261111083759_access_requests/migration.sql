CREATE TABLE "auth"."access_request" (
	"id" text PRIMARY KEY,
	"requester_id" text NOT NULL,
	"kind" text NOT NULL,
	"role" text NOT NULL,
	"email" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "access_request_created_at_idx" ON "auth"."access_request" ("created_at");--> statement-breakpoint
CREATE INDEX "access_request_requester_id_idx" ON "auth"."access_request" ("requester_id");--> statement-breakpoint
ALTER TABLE "auth"."access_request" ADD CONSTRAINT "access_request_requester_id_user_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;