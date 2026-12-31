ALTER TABLE `auth_access_request` ADD `state` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `auth_access_request` ADD `closed_at` integer;