CREATE TABLE `system_config_applies` (
	`version` text NOT NULL,
	`previous_version` text DEFAULT '' NOT NULL,
	`generation` integer NOT NULL,
	`source` text NOT NULL,
	`applied_at` integer NOT NULL,
	`page_hashes` text NOT NULL,
	`file_hashes` text
);
--> statement-breakpoint
CREATE TABLE `system_config_apply_runs` (
	`run_id` text PRIMARY KEY,
	`version` text NOT NULL,
	`queued_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `config_applies_version_unique` ON `system_config_applies` (`version`);