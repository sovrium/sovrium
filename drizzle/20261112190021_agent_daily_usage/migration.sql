CREATE TABLE "system"."ai_agent_daily_usage" (
	"agent" text,
	"day" text,
	"tokens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_agent_daily_usage_pkey" PRIMARY KEY("agent","day")
);
