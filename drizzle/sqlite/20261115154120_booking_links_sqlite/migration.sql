CREATE TABLE `system_booking_links` (
	`digest` text PRIMARY KEY,
	`form_name` text NOT NULL,
	`question` text NOT NULL,
	`table_name` text NOT NULL,
	`record_id` text NOT NULL,
	`language` text,
	`moves` integer DEFAULT 0 NOT NULL,
	`starts_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `booking_links_record_idx` ON `system_booking_links` (`table_name`,`record_id`);--> statement-breakpoint
CREATE INDEX `booking_links_starts_at_idx` ON `system_booking_links` (`starts_at`);