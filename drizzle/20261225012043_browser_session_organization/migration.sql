ALTER TABLE "system"."browser_sessions" DROP CONSTRAINT "browser_sessions_pkey";--> statement-breakpoint
ALTER TABLE "system"."browser_sessions" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."browser_sessions" ADD CONSTRAINT "browser_sessions_name_organization_unique" UNIQUE NULLS NOT DISTINCT("name","organization_id");