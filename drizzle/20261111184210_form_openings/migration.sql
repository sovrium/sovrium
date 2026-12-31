CREATE TABLE "system"."form_openings" (
	"form_name" text NOT NULL,
	"opening_key" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"is_open" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_openings_form_key_unique" ON "system"."form_openings" ("form_name","opening_key");