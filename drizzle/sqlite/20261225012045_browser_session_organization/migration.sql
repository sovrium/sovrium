PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_system_browser_sessions` (
	`name` text NOT NULL,
	`jar` text NOT NULL,
	`updated_at` integer NOT NULL,
	`organization_id` text
);
--> statement-breakpoint
INSERT INTO `__new_system_browser_sessions`(`name`, `jar`, `updated_at`) SELECT `name`, `jar`, `updated_at` FROM `system_browser_sessions`;--> statement-breakpoint
DROP TABLE `system_browser_sessions`;--> statement-breakpoint
ALTER TABLE `__new_system_browser_sessions` RENAME TO `system_browser_sessions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `browser_sessions_name_organization_unique` ON `system_browser_sessions` (`name`,coalesce(organization_id, ''));