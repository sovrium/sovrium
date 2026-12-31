CREATE TABLE `system_automation_run_writes` (
	`id` text PRIMARY KEY,
	`run_id` text NOT NULL,
	`seq` integer NOT NULL,
	`table_name` text NOT NULL,
	`record_id` text,
	`kind` text NOT NULL,
	`previous` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_system_automation_run_writes_run_id_system_automation_runs_id_fk` FOREIGN KEY (`run_id`) REFERENCES `system_automation_runs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `record_table` text;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `record_id` text;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `record_lock` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `automation_runs_automationId_createdAt_idx` ON `system_automation_runs` (`automation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_runs_status_createdAt_idx` ON `system_automation_runs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `automation_approval_requests_record_idx` ON `system_automation_approval_requests` (`record_table`,`record_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_approval_requests_record_lock_idx` ON `system_automation_approval_requests` (`record_table`,`record_id`) WHERE status = 'pending' AND record_lock = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `automation_run_writes_run_seq_unique` ON `system_automation_run_writes` (`run_id`,`seq`);--> statement-breakpoint
CREATE INDEX `automation_run_writes_record_idx` ON `system_automation_run_writes` (`table_name`,`record_id`);