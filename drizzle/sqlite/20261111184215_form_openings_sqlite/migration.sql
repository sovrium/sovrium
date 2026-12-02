CREATE TABLE `system_form_openings` (
	`form_name` text NOT NULL,
	`opening_key` text NOT NULL,
	`at` integer NOT NULL,
	`is_open` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `form_openings_form_key_unique` ON `system_form_openings` (`form_name`,`opening_key`);