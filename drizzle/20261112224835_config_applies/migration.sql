CREATE TABLE "system"."config_applies" (
	"version" text NOT NULL,
	"previous_version" text DEFAULT '' NOT NULL,
	"generation" integer NOT NULL,
	"source" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"page_hashes" jsonb NOT NULL,
	"file_hashes" jsonb
);
--> statement-breakpoint
CREATE TABLE "system"."config_apply_runs" (
	"run_id" text PRIMARY KEY,
	"version" text NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "config_applies_version_unique" ON "system"."config_applies" ("version");