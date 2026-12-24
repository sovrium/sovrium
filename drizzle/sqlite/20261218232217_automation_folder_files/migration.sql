CREATE TABLE `system_automation_folder_files` (
	`automation_name` text NOT NULL,
	`folder` text NOT NULL,
	`path` text NOT NULL,
	`version` text NOT NULL,
	`recorded_at` integer NOT NULL,
	CONSTRAINT `system_automation_folder_files_pk` PRIMARY KEY(`automation_name`, `folder`, `path`)
);
