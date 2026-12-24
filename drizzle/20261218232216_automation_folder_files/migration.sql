CREATE TABLE "system"."automation_folder_files" (
	"automation_name" text,
	"folder" text,
	"path" text,
	"version" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_folder_files_pkey" PRIMARY KEY("automation_name","folder","path")
);
