CREATE TABLE "system"."identity_stamp" (
	"id" integer PRIMARY KEY,
	"value" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
-- The single stamp row every process reads with a session.
INSERT INTO "system"."identity_stamp" ("id", "value") VALUES (1, 0) ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Moves the stamp, at COMMIT and once per transaction. The row triggers are
-- deferred constraint triggers, so the bump runs after every statement of the
-- writing transaction: the stamp row is the LAST lock a writer takes, held only
-- for its commit, and two writers can never deadlock on it. The marker, keyed
-- by the transaction id and local to the transaction, makes every later row of
-- the same transaction skip the update. An UPDATE of the one row, never a
-- sequence: the new value becomes visible in the same commit as the writes it
-- records, never before them.
CREATE FUNCTION "system"."identity_stamp_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('sovrium.identity_stamp_bumped', true) IS DISTINCT FROM pg_current_xact_id()::text THEN
    PERFORM set_config('sovrium.identity_stamp_bumped', pg_current_xact_id()::text, true);
    UPDATE "system"."identity_stamp" SET "value" = "value" + 1 WHERE "id" = 1;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_auth_user" AFTER INSERT OR UPDATE OR DELETE ON "auth"."user" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
-- TRUNCATE fires only statement triggers, which cannot be deferred: these
-- bump inside the statement. TRUNCATE already holds its table exclusively.
CREATE TRIGGER "identity_stamp_auth_user_truncate" AFTER TRUNCATE ON "auth"."user" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_auth_team" AFTER INSERT OR UPDATE OR DELETE ON "auth"."team" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_auth_team_truncate" AFTER TRUNCATE ON "auth"."team" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_auth_team_member" AFTER INSERT OR UPDATE OR DELETE ON "auth"."team_member" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_auth_team_member_truncate" AFTER TRUNCATE ON "auth"."team_member" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_system_user_access" AFTER INSERT OR UPDATE OR DELETE ON "system"."user_access" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_system_user_access_truncate" AFTER TRUNCATE ON "system"."user_access" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "identity_stamp_auth_session" AFTER DELETE ON "auth"."session" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "system"."identity_stamp_bump"();
--> statement-breakpoint
CREATE TRIGGER "identity_stamp_auth_session_truncate" AFTER TRUNCATE ON "auth"."session" FOR EACH STATEMENT EXECUTE FUNCTION "system"."identity_stamp_bump"();
