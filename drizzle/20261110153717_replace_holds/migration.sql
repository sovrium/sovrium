CREATE TABLE "system"."replace_holds" (
	"token" text PRIMARY KEY,
	"key" text NOT NULL,
	"store" text NOT NULL,
	"bucket" text,
	"sent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "replace_holds_key_idx" ON "system"."replace_holds" ("key");