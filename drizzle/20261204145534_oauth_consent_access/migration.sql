ALTER TABLE "auth"."oauth_consent" ADD COLUMN "access" text;--> statement-breakpoint
-- Every consent given before a connection could be read only was promised read and
-- change on its consent screen. Recorded here, so the engine can read an empty
-- value as read only, the fail-safe answer.
UPDATE "auth"."oauth_consent" SET "access" = 'full';
