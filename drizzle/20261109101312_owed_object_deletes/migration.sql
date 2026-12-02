CREATE TABLE "system"."owed_object_deletes" (
	"store" text,
	"key" text,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "owed_object_deletes_pkey" PRIMARY KEY("store","key")
);
