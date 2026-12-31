CREATE TABLE `system_ai_member_usage` (
	`agent` text NOT NULL,
	`user_id` text NOT NULL,
	`period_start` integer NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `system_ai_member_usage_pk` PRIMARY KEY(`agent`, `user_id`, `period_start`),
	CONSTRAINT `fk_system_ai_member_usage_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `system_automation_approval_tables` (
	`id` text PRIMARY KEY,
	`request_id` text NOT NULL,
	`position` integer NOT NULL,
	`table_name` text NOT NULL,
	`lock` integer DEFAULT false NOT NULL,
	`freezing` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_system_automation_approval_tables_request_id_system_automation_approval_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `system_automation_approval_requests`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `ai_member_usage_user_id_idx` ON `system_ai_member_usage` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_approval_tables_requestId_position_idx` ON `system_automation_approval_tables` (`request_id`,`position`);--> statement-breakpoint
CREATE INDEX `automation_approval_tables_tableName_idx` ON `system_automation_approval_tables` (`table_name`,`lock`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_approval_tables_freeze_idx` ON `system_automation_approval_tables` (`table_name`) WHERE freezing = 1;