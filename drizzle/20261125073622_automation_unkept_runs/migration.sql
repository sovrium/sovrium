CREATE TABLE "system"."automation_unkept_runs" (
	"automation_name" text,
	"hour" text,
	"runs" integer DEFAULT 0 NOT NULL,
	"client_errors" integer DEFAULT 0 NOT NULL,
	"total_ms" bigint DEFAULT 0 NOT NULL,
	"slowest_ms" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "automation_unkept_runs_pkey" PRIMARY KEY("automation_name","hour")
);
