ALTER TABLE "system"."organization_closures" DROP CONSTRAINT "organization_closures_organization_id_organization_id_fkey";--> statement-breakpoint
ALTER TABLE "auth"."user" ADD COLUMN "last_organization_id" text;--> statement-breakpoint
ALTER TABLE "system"."organization_closures" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "system"."organization_closures" ADD COLUMN "erased_at" timestamp with time zone;