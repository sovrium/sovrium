CREATE TABLE `system_record_comment_attachments` (
	`id` text PRIMARY KEY,
	`comment_id` text NOT NULL,
	`user_id` text NOT NULL,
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
CREATE INDEX `record_comment_attachments_comment_idx` ON `system_record_comment_attachments` (`comment_id`,`position`);--> statement-breakpoint
CREATE INDEX `record_comment_attachments_user_idx` ON `system_record_comment_attachments` (`user_id`);