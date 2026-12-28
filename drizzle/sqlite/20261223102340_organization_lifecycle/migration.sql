ALTER TABLE `auth_user` ADD `last_organization_id` text;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_system_organization_closures` (
	`organization_id` text PRIMARY KEY,
	`closed_at` integer NOT NULL,
	`opened_at` integer,
	`erased_at` integer
);
--> statement-breakpoint
INSERT INTO `__new_system_organization_closures`(`organization_id`, `closed_at`) SELECT `organization_id`, `closed_at` FROM `system_organization_closures`;--> statement-breakpoint
DROP TABLE `system_organization_closures`;--> statement-breakpoint
ALTER TABLE `__new_system_organization_closures` RENAME TO `system_organization_closures`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
--> statement-breakpoint
-- The rebuild above dropped the table's triggers: a write to it moves the
-- identity stamp, as before.
CREATE TRIGGER `identity_stamp_system_organization_closures_insert` AFTER INSERT ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_organization_closures_update` AFTER UPDATE ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_organization_closures_delete` AFTER DELETE ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
