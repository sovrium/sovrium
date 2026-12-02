PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_auth_invite_link_invitation` (
	`user_id` text PRIMARY KEY,
	`link_id` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_auth_invite_link_invitation_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_auth_invite_link_invitation_link_id_auth_invite_link_id_fk` FOREIGN KEY (`link_id`) REFERENCES `auth_invite_link`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_auth_invite_link_invitation`(`user_id`, `link_id`, `created_at`) SELECT `user_id`, `link_id`, `created_at` FROM `auth_invite_link_invitation`;--> statement-breakpoint
DROP TABLE `auth_invite_link_invitation`;--> statement-breakpoint
ALTER TABLE `__new_auth_invite_link_invitation` RENAME TO `auth_invite_link_invitation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;