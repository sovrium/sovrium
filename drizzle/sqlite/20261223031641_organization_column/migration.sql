CREATE TABLE `system_organization_closures` (
	`organization_id` text PRIMARY KEY,
	`closed_at` integer NOT NULL,
	CONSTRAINT `fk_system_organization_closures_organization_id_auth_organization_id_fk` FOREIGN KEY (`organization_id`) REFERENCES `auth_organization`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `auth_api_key` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `auth_device_code` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_activity_logs` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system__admin_search_index` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_activity_logs` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_chat_attachments` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_conversations` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_embeddings` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_tool_calls` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_ai_facts` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_automation_runs` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_automation_digest_buckets` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_automation_state` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_calendar_feed_tokens` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_record_shares` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_user_favorites` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_user_recent_items` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_form_clocks` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_form_submissions` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_notifications` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_record_comments` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_signature_requests` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_file_storage_metadata` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_template_runs` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_user_access` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_webhook_deliveries` ADD `organization_id` text;--> statement-breakpoint
ALTER TABLE `system_webhook_outbox` ADD `organization_id` text;--> statement-breakpoint
DROP INDEX `automation_state_automation_key_idx`;--> statement-breakpoint
DROP INDEX `calendar_feed_tokens_user_table_unique`;--> statement-breakpoint
DROP INDEX `form_clocks_user_form_unique`;--> statement-breakpoint
DROP INDEX `template_runs_slot_unique`;--> statement-breakpoint
CREATE INDEX `apiKey_organizationId_idx` ON `auth_api_key` (`organization_id`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `activity_logs_organization_created_at_idx` ON `system_activity_logs` (`organization_id`,`created_at`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `ai_embeddings_organization_agent_idx` ON `system_ai_embeddings` (`organization_id`,`agent_name`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `automation_runs_organization_created_idx` ON `system_automation_runs` (`organization_id`,`created_at`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `automation_approval_requests_organization_status_idx` ON `system_automation_approval_requests` (`organization_id`,`status`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `automation_digest_buckets_key_organization_idx` ON `system_automation_digest_buckets` (`digest_key`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_state_automation_key_organization_unique` ON `system_automation_state` (`automation_id`,`key`,coalesce(organization_id, ''));--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_feed_tokens_user_table_organization_unique` ON `system_calendar_feed_tokens` (`user_id`,`table_name`,coalesce(organization_id, ''));--> statement-breakpoint
CREATE UNIQUE INDEX `form_clocks_user_form_organization_unique` ON `system_form_clocks` (`user_id`,`form_name`,coalesce(organization_id, ''));--> statement-breakpoint
CREATE INDEX `form_submissions_organization_submitted_idx` ON `system_form_submissions` (`organization_id`,`submitted_at`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `signature_requests_organization_created_idx` ON `system_signature_requests` (`organization_id`,`created_at`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `file_storage_metadata_organization_idx` ON `system_file_storage_metadata` (`organization_id`) WHERE organization_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `template_runs_slot_organization_unique` ON `system_template_runs` (`table_name`,`template_name`,`scheduled_at`,coalesce(organization_id, ''));--> statement-breakpoint
-- Who belongs to which organisation, and whether it is closed, decide what a
-- caller may read: a write to either moves the identity stamp.
CREATE TRIGGER `identity_stamp_auth_member_insert` AFTER INSERT ON `auth_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_member_update` AFTER UPDATE ON `auth_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_member_delete` AFTER DELETE ON `auth_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_organization_closures_insert` AFTER INSERT ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_organization_closures_update` AFTER UPDATE ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_organization_closures_delete` AFTER DELETE ON `system_organization_closures`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
