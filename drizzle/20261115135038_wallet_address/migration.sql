CREATE TABLE "auth"."wallet_address" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"chain" text NOT NULL,
	"address" text NOT NULL,
	"chain_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "walletAddress_chain_address_idx" ON "auth"."wallet_address" ("chain","address");--> statement-breakpoint
CREATE INDEX "walletAddress_userId_idx" ON "auth"."wallet_address" ("user_id");--> statement-breakpoint
ALTER TABLE "auth"."wallet_address" ADD CONSTRAINT "wallet_address_user_id_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE CASCADE;