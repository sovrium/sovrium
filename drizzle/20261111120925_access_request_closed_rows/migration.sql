ALTER TABLE "auth"."access_request" ADD COLUMN "state" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "auth"."access_request" ADD COLUMN "closed_at" timestamp with time zone;