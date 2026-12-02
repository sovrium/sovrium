CREATE TABLE `system_record_translations` (
	`table_name` text NOT NULL,
	`record_id` text NOT NULL,
	`field_name` text NOT NULL,
	`language` text NOT NULL,
	`source_hash` text NOT NULL,
	`settings_hash` text NOT NULL,
	`value_hash` text NOT NULL,
	CONSTRAINT `system_record_translations_pk` PRIMARY KEY(`table_name`, `record_id`, `field_name`, `language`)
);
