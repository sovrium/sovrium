ALTER TABLE `auth_oauth_consent` ADD `access` text;--> statement-breakpoint
-- Every consent given before a connection could be read only was promised read and
-- change on its consent screen. Recorded here, so the engine can read an empty
-- value as read only, the fail-safe answer.
UPDATE `auth_oauth_consent` SET `access` = 'full';
