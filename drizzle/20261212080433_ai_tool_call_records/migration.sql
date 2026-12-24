CREATE TABLE "system"."ai_tool_call_records" (
	"call_id" text,
	"table_name" text,
	"record_id" text,
	CONSTRAINT "ai_tool_call_records_pkey" PRIMARY KEY("call_id","table_name","record_id")
);
--> statement-breakpoint
CREATE INDEX "ai_tool_call_records_record_idx" ON "system"."ai_tool_call_records" ("table_name","record_id");--> statement-breakpoint
ALTER TABLE "system"."ai_tool_call_records" ADD CONSTRAINT "ai_tool_call_records_call_id_ai_tool_calls_id_fkey" FOREIGN KEY ("call_id") REFERENCES "system"."ai_tool_calls"("id") ON DELETE CASCADE;--> statement-breakpoint
-- A call logged before this table listed the records it named or answered can
-- never be found again when one of them is deleted for good: its arguments and
-- answer are cleared once, here. The tool, caller, role and time stay. A
-- migration runs once, so a call logged after this upgrade is never touched.
UPDATE "system"."ai_tool_calls" SET "input" = NULL, "output" = NULL WHERE "input" IS NOT NULL OR "output" IS NOT NULL;
