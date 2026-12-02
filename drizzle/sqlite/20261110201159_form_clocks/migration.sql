CREATE TABLE `system_form_clocks` (
	`user_id` text NOT NULL,
	`form_name` text NOT NULL,
	`started_at` integer NOT NULL,
	CONSTRAINT `fk_system_form_clocks_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_clocks_user_form_unique` ON `system_form_clocks` (`user_id`,`form_name`);