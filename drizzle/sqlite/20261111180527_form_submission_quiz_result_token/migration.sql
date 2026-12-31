ALTER TABLE `system_form_submissions` ADD `result_token_hash` text;--> statement-breakpoint
CREATE INDEX `form_submissions_resultTokenHash_idx` ON `system_form_submissions` (`result_token_hash`);