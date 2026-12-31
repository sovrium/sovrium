-- The written order of the history, a tie-breaker after created_at. The column
-- is added bare, so no stored entry is filled and the table is not rewritten;
-- the sequence it owns then numbers every entry written from now on.
ALTER TABLE "system"."activity_logs" ADD COLUMN "seq" bigint;--> statement-breakpoint
CREATE SEQUENCE "system"."activity_logs_seq_seq" OWNED BY "system"."activity_logs"."seq";--> statement-breakpoint
ALTER TABLE "system"."activity_logs" ALTER COLUMN "seq" SET DEFAULT nextval('"system"."activity_logs_seq_seq"'::regclass);