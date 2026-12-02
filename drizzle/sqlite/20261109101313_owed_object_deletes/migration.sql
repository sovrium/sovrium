CREATE TABLE `system_owed_object_deletes` (
	`store` text NOT NULL,
	`key` text NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `system_owed_object_deletes_pk` PRIMARY KEY(`store`, `key`)
);
