ALTER TABLE `system_automation_approval_requests` ADD `agent_run_id` text REFERENCES system_automation_runs(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `origin` text;--> statement-breakpoint
ALTER TABLE `system_automation_approval_requests` ADD `execution` text;--> statement-breakpoint
CREATE INDEX `automation_approval_requests_agentRunId_idx` ON `system_automation_approval_requests` (`agent_run_id`);