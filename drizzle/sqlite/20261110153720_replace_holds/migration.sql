CREATE TABLE `system_replace_holds` (
	`token` text PRIMARY KEY,
	`key` text NOT NULL,
	`store` text NOT NULL,
	`bucket` text,
	`sent` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `replace_holds_key_idx` ON `system_replace_holds` (`key`);