ALTER TABLE `system_automation_runs` ADD `failure_key` text;--> statement-breakpoint
ALTER TABLE `system_automation_runs` ADD `occurrences` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `automation_runs_automationId_failureKey_idx` ON `system_automation_runs` (`automation_id`,`failure_key`);