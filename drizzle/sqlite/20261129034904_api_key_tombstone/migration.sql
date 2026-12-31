CREATE TABLE `auth_api_key_tombstone` (
	`id` text PRIMARY KEY,
	`reference_id` text NOT NULL,
	`name` text,
	`start` text,
	`key_hash` text NOT NULL,
	`reason` text NOT NULL,
	`revoked_at` integer NOT NULL,
	`refused_count` integer DEFAULT 0 NOT NULL,
	`last_refused_at` integer,
	CONSTRAINT `fk_auth_api_key_tombstone_reference_id_auth_user_id_fk` FOREIGN KEY (`reference_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `apiKeyTombstone_referenceId_idx` ON `auth_api_key_tombstone` (`reference_id`);--> statement-breakpoint
CREATE INDEX `apiKeyTombstone_keyHash_idx` ON `auth_api_key_tombstone` (`key_hash`);