CREATE TABLE `system_ai_tool_call_records` (
	`call_id` text NOT NULL,
	`table_name` text NOT NULL,
	`record_id` text NOT NULL,
	CONSTRAINT `system_ai_tool_call_records_pk` PRIMARY KEY(`call_id`, `table_name`, `record_id`),
	CONSTRAINT `fk_system_ai_tool_call_records_call_id_system_ai_tool_calls_id_fk` FOREIGN KEY (`call_id`) REFERENCES `system_ai_tool_calls`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `ai_tool_call_records_record_idx` ON `system_ai_tool_call_records` (`table_name`,`record_id`);--> statement-breakpoint
-- A call logged before this table listed the records it named or answered can
-- never be found again when one of them is deleted for good: its arguments and
-- answer are cleared once, here. The tool, caller, role and time stay. A
-- migration runs once, so a call logged after this upgrade is never touched.
UPDATE `system_ai_tool_calls` SET `input` = NULL, `output` = NULL WHERE `input` IS NOT NULL OR `output` IS NOT NULL;
