CREATE TABLE `system_record_shares` (
	`id` text PRIMARY KEY,
	`table_name` text NOT NULL,
	`record_id` text NOT NULL,
	`recipient_user_id` text,
	`recipient_group` text,
	`level` text NOT NULL,
	`shared_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`expires_at` integer,
	CONSTRAINT `fk_system_record_shares_recipient_user_id_auth_user_id_fk` FOREIGN KEY (`recipient_user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_system_record_shares_shared_by_auth_user_id_fk` FOREIGN KEY (`shared_by`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE,
	CONSTRAINT "record_shares_one_recipient_check" CHECK(("recipient_user_id" IS NULL) <> ("recipient_group" IS NULL)),
	CONSTRAINT "record_shares_level_check" CHECK("level" IN ('view', 'comment', 'edit', 'full'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `record_shares_user_uidx` ON `system_record_shares` (`table_name`,`record_id`,`recipient_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `record_shares_group_uidx` ON `system_record_shares` (`table_name`,`record_id`,`recipient_group`);--> statement-breakpoint
CREATE INDEX `record_shares_recipient_user_idx` ON `system_record_shares` (`recipient_user_id`);--> statement-breakpoint
CREATE INDEX `record_shares_shared_by_idx` ON `system_record_shares` (`shared_by`);