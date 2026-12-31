CREATE TABLE `system_user_view_state` (
	`user_id` text NOT NULL,
	`view_key` text NOT NULL,
	`state` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_system_user_view_state_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_view_state_user_key_unique` ON `system_user_view_state` (`user_id`,`view_key`);