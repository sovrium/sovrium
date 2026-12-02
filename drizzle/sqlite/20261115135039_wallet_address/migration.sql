CREATE TABLE `auth_wallet_address` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`chain` text NOT NULL,
	`address` text NOT NULL,
	`chain_id` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_auth_wallet_address_user_id_auth_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `auth_user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `walletAddress_chain_address_idx` ON `auth_wallet_address` (`chain`,`address`);--> statement-breakpoint
CREATE INDEX `walletAddress_userId_idx` ON `auth_wallet_address` (`user_id`);