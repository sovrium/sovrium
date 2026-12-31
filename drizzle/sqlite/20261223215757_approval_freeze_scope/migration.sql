ALTER TABLE `system_automation_approval_tables` ADD `freeze_scope` text DEFAULT '' NOT NULL;--> statement-breakpoint
DROP INDEX `automation_approval_tables_freeze_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `automation_approval_tables_freeze_idx` ON `system_automation_approval_tables` (`table_name`,`freeze_scope`) WHERE freezing = 1;