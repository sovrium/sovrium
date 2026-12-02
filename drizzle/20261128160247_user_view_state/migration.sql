CREATE TABLE "system"."user_view_state" (
	"user_id" text NOT NULL,
	"view_key" text NOT NULL,
	"state" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "user_view_state_user_key_unique" ON "system"."user_view_state" ("user_id","view_key");--> statement-breakpoint
ALTER TABLE "system"."user_view_state" ADD CONSTRAINT "user_view_state_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;