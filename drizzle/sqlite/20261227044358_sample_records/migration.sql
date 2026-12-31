CREATE TABLE `system_sample_records` (
	`kind` text NOT NULL,
	`table_name` text DEFAULT '' NOT NULL,
	`record_id` text NOT NULL,
	`email` text,
	`organization_id` text,
	`noted_at` integer NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_system_record_comment_attachments` (
	`id` text PRIMARY KEY,
	`comment_id` text NOT NULL,
	`user_id` text,
	`storage_key` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`size` integer NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_system_record_comment_attachments_comment_id_system_record_comments_id_fk` FOREIGN KEY (`comment_id`) REFERENCES `system_record_comments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_system_record_comment_attachments_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_system_record_comment_attachments`(`id`, `comment_id`, `user_id`, `storage_key`, `name`, `type`, `size`, `position`, `created_at`) SELECT `id`, `comment_id`, `user_id`, `storage_key`, `name`, `type`, `size`, `position`, `created_at` FROM `system_record_comment_attachments`;--> statement-breakpoint
DROP TABLE `system_record_comment_attachments`;--> statement-breakpoint
ALTER TABLE `__new_system_record_comment_attachments` RENAME TO `system_record_comment_attachments`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `record_comment_attachments_comment_idx` ON `system_record_comment_attachments` (`comment_id`,`position`);--> statement-breakpoint
CREATE INDEX `record_comment_attachments_user_idx` ON `system_record_comment_attachments` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sample_records_entry_unique` ON `system_sample_records` (`kind`,`table_name`,`record_id`);--> statement-breakpoint
CREATE INDEX `sample_records_organization_idx` ON `system_sample_records` (`organization_id`);