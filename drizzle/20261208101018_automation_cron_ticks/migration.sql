CREATE TABLE "system"."automation_cron_ticks" (
	"automation_name" text,
	"entry" text,
	"tick_at" timestamp with time zone,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_cron_ticks_pkey" PRIMARY KEY("automation_name","entry","tick_at")
);
