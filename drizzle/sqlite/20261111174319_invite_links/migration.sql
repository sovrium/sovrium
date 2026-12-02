CREATE TABLE `auth_invite_link_invitation` (
	`user_id` text PRIMARY KEY,
	`link_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_auth_invite_link_invitation_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `auth_invite_link` (
	`id` text PRIMARY KEY,
	`secret_hash` text NOT NULL UNIQUE,
	`creator_id` text NOT NULL,
	`role` text NOT NULL,
	`max_uses` integer,
	`uses` integer DEFAULT 0 NOT NULL,
	`allowed_email_domains` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT `fk_auth_invite_link_creator_id_auth_user_id_fk` FOREIGN KEY (`creator_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `invite_link_creator_id_idx` ON `auth_invite_link` (`creator_id`);--> statement-breakpoint
CREATE INDEX `invite_link_expires_at_idx` ON `auth_invite_link` (`expires_at`);