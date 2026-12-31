CREATE TABLE `system_identity_stamp` (
	`id` integer PRIMARY KEY,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
-- The single stamp row every process reads with a session.
INSERT INTO `system_identity_stamp` (`id`, `value`) VALUES (1, 0) ON CONFLICT (`id`) DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_user_insert` AFTER INSERT ON `auth_user`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_user_update` AFTER UPDATE ON `auth_user`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_user_delete` AFTER DELETE ON `auth_user`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_insert` AFTER INSERT ON `auth_team`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_update` AFTER UPDATE ON `auth_team`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_delete` AFTER DELETE ON `auth_team`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_member_insert` AFTER INSERT ON `auth_team_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_member_update` AFTER UPDATE ON `auth_team_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_team_member_delete` AFTER DELETE ON `auth_team_member`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_user_access_insert` AFTER INSERT ON `system_user_access`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_user_access_update` AFTER UPDATE ON `system_user_access`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_system_user_access_delete` AFTER DELETE ON `system_user_access`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
--> statement-breakpoint
CREATE TRIGGER `identity_stamp_auth_session_delete` AFTER DELETE ON `auth_session`
BEGIN
  UPDATE `system_identity_stamp` SET `value` = `value` + 1 WHERE `id` = 1;
END;
