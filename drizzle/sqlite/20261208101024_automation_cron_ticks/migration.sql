CREATE TABLE `system_automation_cron_ticks` (
	`automation_name` text NOT NULL,
	`entry` text NOT NULL,
	`tick_at` integer NOT NULL,
	`claimed_at` integer NOT NULL,
	CONSTRAINT `system_automation_cron_ticks_pk` PRIMARY KEY(`automation_name`, `entry`, `tick_at`)
);
