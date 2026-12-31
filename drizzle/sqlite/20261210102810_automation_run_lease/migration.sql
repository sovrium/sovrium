ALTER TABLE `system_automation_runs` ADD `owner_server` text;--> statement-breakpoint
ALTER TABLE `system_automation_runs` ADD `lease_until` integer;--> statement-breakpoint
CREATE INDEX `automation_runs_automationId_status_idx` ON `system_automation_runs` (`automation_id`,`status`);