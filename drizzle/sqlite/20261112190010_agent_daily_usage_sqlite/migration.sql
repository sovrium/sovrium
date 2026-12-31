CREATE TABLE `system_ai_agent_daily_usage` (
	`agent` text NOT NULL,
	`day` text NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `system_ai_agent_daily_usage_pk` PRIMARY KEY(`agent`, `day`)
);
