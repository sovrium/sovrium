ALTER TABLE `system_automation_runs` ADD `acted_as` text REFERENCES auth_user(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `reminders_sent` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `last_reminded_at` integer;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `next_reminder_at` integer;--> statement-breakpoint
CREATE INDEX `automation_approval_requests_status_nextReminderAt_idx` ON `system_automation_approval_requests` (`status`,`next_reminder_at`);