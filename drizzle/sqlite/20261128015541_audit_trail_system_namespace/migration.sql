-- The trail used to be kept in `audit_log`, a name an app may give a table of
-- its own. That table is NOT dropped here, nor its indexes: whether it is the
-- trail or a table the app declared can only be told by its shape, which plain
-- SQLite SQL cannot branch on. The step that runs after this set
-- (`audit-trail-relocation.ts`) reads the shape, carries the trail's entries
-- into `system_audit_log` and drops the old table when it is the trail, and
-- leaves an app's table as it stands.
CREATE TABLE `system_audit_log` (
	`id` text PRIMARY KEY,
	`created_at` integer NOT NULL,
	`action` text NOT NULL,
	`actor_id` text,
	`actor_type` text NOT NULL,
	`actor_role` text NOT NULL,
	`actor_email` text,
	`resource_type` text NOT NULL,
	`resource_id` text NOT NULL,
	`resource_name` text,
	`severity` text NOT NULL,
	`result` text NOT NULL,
	`transport` text DEFAULT 'api' NOT NULL,
	`metadata` text,
	CONSTRAINT `fk_system_audit_log_actor_id_auth_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `auth_user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `system_audit_log_action_idx` ON `system_audit_log` (`action`);--> statement-breakpoint
CREATE INDEX `system_audit_log_actor_id_idx` ON `system_audit_log` (`actor_id`);--> statement-breakpoint
CREATE INDEX `system_audit_log_created_at_idx` ON `system_audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `system_audit_log_severity_idx` ON `system_audit_log` (`severity`);--> statement-breakpoint
CREATE INDEX `system_audit_log_result_idx` ON `system_audit_log` (`result`);--> statement-breakpoint
CREATE INDEX `system_audit_log_resource_type_idx` ON `system_audit_log` (`resource_type`);--> statement-breakpoint
CREATE INDEX `system_audit_log_transport_idx` ON `system_audit_log` (`transport`);
