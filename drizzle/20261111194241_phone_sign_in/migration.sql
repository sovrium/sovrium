CREATE TABLE "auth"."phone_code_send" (
	"id" text PRIMARY KEY,
	"kind" text NOT NULL,
	"subject_hash" text NOT NULL,
	"client_hash" text,
	"created_at" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth"."phone_code" (
	"id" text PRIMARY KEY,
	"number_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"client_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	"expires_at" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "auth"."user" ADD COLUMN "phone_number" text;--> statement-breakpoint
ALTER TABLE "auth"."user" ADD COLUMN "phone_number_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_phone_number_confirmed_uidx" ON "auth"."user" ("phone_number") WHERE "phone_number_verified";--> statement-breakpoint
CREATE INDEX "phoneCodeSend_kind_createdAt_idx" ON "auth"."phone_code_send" ("kind","created_at");--> statement-breakpoint
CREATE INDEX "phoneCodeSend_subjectHash_idx" ON "auth"."phone_code_send" ("subject_hash");--> statement-breakpoint
CREATE INDEX "phoneCodeSend_clientHash_idx" ON "auth"."phone_code_send" ("client_hash");--> statement-breakpoint
CREATE INDEX "phoneCode_numberHash_idx" ON "auth"."phone_code" ("number_hash");--> statement-breakpoint
CREATE INDEX "phoneCode_createdAt_idx" ON "auth"."phone_code" ("created_at");