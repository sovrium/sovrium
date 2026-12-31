CREATE TABLE `system_automation_approval_votes` (
	`id` text PRIMARY KEY,
	`request_id` text NOT NULL,
	`user_id` text,
	`decision` text,
	`decided_at` integer,
	CONSTRAINT `fk_system_automation_approval_votes_request_id_system_automation_approval_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `system_automation_approval_requests`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_system_automation_approval_votes_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `required_approvals` integer;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `electorate_size` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `automation_approval_votes_requestId_userId_idx` ON `system_automation_approval_votes` (`request_id`,`user_id`);