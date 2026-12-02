CREATE TABLE `auth_access_request` (
	`id` text PRIMARY KEY,
	`requester_id` text NOT NULL,
	`kind` text NOT NULL,
	`role` text NOT NULL,
	`email` text,
	`note` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_auth_access_request_requester_id_auth_user_id_fk` FOREIGN KEY (`requester_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `access_request_created_at_idx` ON `auth_access_request` (`created_at`);--> statement-breakpoint
CREATE INDEX `access_request_requester_id_idx` ON `auth_access_request` (`requester_id`);