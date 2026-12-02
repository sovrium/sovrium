CREATE TABLE `system_automation_unkept_runs` (
	`automation_name` text NOT NULL,
	`hour` text NOT NULL,
	`runs` integer DEFAULT 0 NOT NULL,
	`client_errors` integer DEFAULT 0 NOT NULL,
	`total_ms` integer DEFAULT 0 NOT NULL,
	`slowest_ms` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `system_automation_unkept_runs_pk` PRIMARY KEY(`automation_name`, `hour`)
);
