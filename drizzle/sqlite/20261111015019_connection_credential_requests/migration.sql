CREATE TABLE `system_connection_credential_requests` (
	`id` text PRIMARY KEY,
	`connection_id` text NOT NULL,
	`secret_hash` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	CONSTRAINT `fk_system_connection_credential_requests_connection_id_system_connections_id_fk` FOREIGN KEY (`connection_id`) REFERENCES `system_connections`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_system_connection_credential_requests_created_by_auth_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `auth_user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connection_credential_requests_secretHash_unique` ON `system_connection_credential_requests` (`secret_hash`);--> statement-breakpoint
CREATE INDEX `connection_credential_requests_expiresAt_idx` ON `system_connection_credential_requests` (`expires_at`);