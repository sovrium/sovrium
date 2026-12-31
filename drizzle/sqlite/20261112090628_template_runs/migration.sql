CREATE TABLE `system_template_runs` (
	`table_name` text NOT NULL,
	`template_name` text NOT NULL,
	`scheduled_at` integer NOT NULL,
	`record_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_runs_slot_unique` ON `system_template_runs` (`table_name`,`template_name`,`scheduled_at`);