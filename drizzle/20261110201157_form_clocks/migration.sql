CREATE TABLE "system"."form_clocks" (
	"user_id" text NOT NULL,
	"form_name" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "form_clocks_user_form_unique" ON "system"."form_clocks" ("user_id","form_name");--> statement-breakpoint
ALTER TABLE "system"."form_clocks" ADD CONSTRAINT "form_clocks_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;