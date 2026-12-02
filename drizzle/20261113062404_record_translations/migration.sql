CREATE TABLE "system"."record_translations" (
	"table_name" text,
	"record_id" text,
	"field_name" text,
	"language" text,
	"source_hash" text NOT NULL,
	"settings_hash" text NOT NULL,
	"value_hash" text NOT NULL,
	CONSTRAINT "record_translations_pkey" PRIMARY KEY("table_name","record_id","field_name","language")
);
