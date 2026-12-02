/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text of every statement the database triggers step writes. Pure: each
 * takes validated names and returns one statement, which the step runs through
 * `executeSingleStatement`. The functions' own statements are the database
 * functions' (`postgres-functions-ddl.ts`), reused as they are.
 *
 * Every identifier is checked against the name rule and written between double
 * quotes; the comments and the setting names are the only literals, escaped.
 * No record value is ever written into these texts: a trigger receives the
 * record as `NEW`, typed.
 */

import {
  KEPT_SOMETHING_SENTENCE,
  TRIGGER_GUARD_SQLSTATE,
} from '@/domain/errors/declared-trigger-error'
import { escapeSqlString } from '@/domain/kernel/sql/sql-formatting'
import { REFINEMENT_REQUESTER_SETTING } from '../ai-compute-trigger-payload'
import { ENGINE_WRITE_SETTING } from '../generators/approval-lock-triggers'
import { INSERTED_ID_SETTING } from '../lookup/lookup-view-triggers'
import { functionRoleName, hex, quoteName } from './postgres-functions-ddl'

/**
 * The transaction-local setting an engine write for its own upkeep sets, and
 * every declared trigger's `WHEN` reads: such a write fires no declared trigger.
 */
export const UPKEEP_SETTING = 'sovrium.upkeep'

/**
 * What the trigger role's name hashes beside the database's name: a NUL byte
 * starts it, which no app role's name can hold, so it never names a function role.
 */
const TRIGGER_ROLE_MARKER = '\u0000trigger'

/** The database role that runs an app's triggers: one per database. */
export const triggerRoleName = (database: string): string =>
  functionRoleName(database, TRIGGER_ROLE_MARKER)

/** The schema holding the declared trigger functions and nothing else: one per database. */
export const triggerContextName = (database: string): string =>
  `sovrium_trg_${hex([database, TRIGGER_ROLE_MARKER], 12)}`

export const commentTriggerRoleDdl = (role: string, database: string): string =>
  // sql-literal: ddl -- COMMENT ON takes a literal, never a parameter; the text is the database's name
  `COMMENT ON ROLE ${quoteName(role)} IS '${escapeSqlString(`Sovrium: runs the database triggers in the database "${database}"`)}'`

export const commentTriggerContextDdl = (context: string): string =>
  `COMMENT ON SCHEMA ${quoteName(context)} IS 'Sovrium: the database triggers'`

/** What every declared trigger's database name starts with: before every trigger of the engine's. */
export const DECLARED_TRIGGER_PREFIX = '_sovrium_t_'

/** The guard triggers' names, and their functions in the `system` schema. */
export const GUARD_START = '_sovrium_guard_start'
export const GUARD_END = '_sovrium_guard_end'
const GUARD_START_FUNCTION = 'sovrium_trigger_guard_start'
const GUARD_END_FUNCTION = 'sovrium_trigger_guard_end'
const GUARD_DIGEST_FUNCTION = 'sovrium_trigger_guard_digest'

/** The guard's functions, by name, in the `system` schema. */
export const GUARD_FUNCTIONS = [
  GUARD_START_FUNCTION,
  GUARD_END_FUNCTION,
  GUARD_DIGEST_FUNCTION,
] as const

/** The temporary table, owned by the app's role, where the guard keeps each statement's digest. */
const GUARD_TABLE = 'sovrium_trigger_guard'

/** A declared trigger's name in the database. */
export const declaredTriggerName = (name: string): string => `${DECLARED_TRIGGER_PREFIX}${name}`

/** One declared trigger, as its statement writes it. */
export interface TriggerDdlInput {
  readonly name: string
  readonly relation: string
  readonly timing: 'before' | 'after'
  readonly events: readonly string[]
  readonly context: string
  readonly functionName: string
}

const EVENT_WORDS: Readonly<Record<string, string>> = { insert: 'INSERT', update: 'UPDATE' }

const eventsClause = (events: readonly string[]): string =>
  events
    .map((event) => {
      const word = EVENT_WORDS[event]
      if (word === undefined) throw new Error(`Refusing to write "${event}" as a trigger event.`)
      return word
    })
    .join(' OR ')

/**
 * A declared trigger: a row trigger on the app's relation, fired before or
 * after an insert or update, except during the engine's upkeep, running its
 * function from the trigger context.
 */
export const createTriggerDdl = (input: TriggerDdlInput): string =>
  [
    `CREATE OR REPLACE TRIGGER ${quoteName(declaredTriggerName(input.name))}`,
    `${input.timing === 'before' ? 'BEFORE' : 'AFTER'} ${eventsClause(input.events)}`,
    `ON "public".${quoteName(input.relation)} FOR EACH ROW`,
    `WHEN (current_setting('${UPKEEP_SETTING}', true) IS DISTINCT FROM 'on')`,
    `EXECUTE FUNCTION ${quoteName(input.context)}.${quoteName(input.functionName)}()`,
  ].join(' ')

/** A trigger dropped from an app relation, by its database name. */
export const dropTriggerDdl = (databaseName: string, relation: string): string =>
  `DROP TRIGGER IF EXISTS ${quoteName(databaseName)} ON "public".${quoteName(relation)}`

/** `EXECUTE` on a trigger function for the app's role, which creating a trigger needs. */
export const grantTriggerFunctionDdl = (
  context: string,
  functionName: string,
  appRole: string
): string =>
  `GRANT EXECUTE ON FUNCTION ${quoteName(context)}.${quoteName(functionName)}() TO ${quoteName(appRole)}`

/** A setting name as the guard reads it: `prefix.name`, lower case. */
const SETTING_NAME = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/

/**
 * Every setting the engine reads or sets, which any role may change: the guard
 * reads each by name whatever a trigger body says, since PostgreSQL lists no
 * custom setting in `pg_settings`. A unit test holds it complete against every
 * `sovrium.` setting the engine's SQL names.
 */
export const ENGINE_SETTINGS = [
  ENGINE_WRITE_SETTING,
  REFINEMENT_REQUESTER_SETTING,
  INSERTED_ID_SETTING,
  UPKEEP_SETTING,
] as const

/** A quoted name, or a name after `SET [SESSION|LOCAL]`, that reads as a custom setting. */
const NAMED_SETTING =
  /'([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)'|\bset\s+(?:session\s+|local\s+)?([a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*)/gi

/**
 * The custom settings the guard compares by name, beside every setting the
 * server lists: the engine's own, every declared secret's (`secretSettings`,
 * `sovrium_secret.<name>`, so a trigger setting one refuses its own write,
 * whether it writes the name or builds it), and every `prefix.name` a trigger
 * body names. PostgreSQL lists a custom setting nowhere a statement can read
 * until its name is known, so these are read one by one.
 */
export const watchedSettings = (
  bodies: readonly string[],
  secretSettings: readonly string[] = []
): readonly string[] =>
  [
    ...new Set([
      ...ENGINE_SETTINGS,
      ...secretSettings,
      ...bodies.flatMap((body) =>
        [...body.matchAll(NAMED_SETTING)].map((match) => (match[1] ?? match[2] ?? '').toLowerCase())
      ),
    ]),
  ]
    .filter((name) => SETTING_NAME.test(name))
    .toSorted()

// sql-literal: ddl -- the guard's own sentence, a constant of the engine
const KEPT_SOMETHING_LITERAL = escapeSqlString(KEPT_SOMETHING_SENTENCE)

/**
 * The digest of every setting of the session: those the server lists, and the
 * custom ones the guard watches by name. An unset watched setting reads as an
 * empty one: PostgreSQL leaves a custom setting it has seen empty for the rest
 * of the session, and every reader treats the two alike.
 */
export const guardDigestFunctionDdl = (watched: readonly string[]): string => {
  const names = watched
    .filter((name) => SETTING_NAME.test(name))
    // sql-literal: ddl -- each name held to the setting-name pattern above
    .map((name) => `'${escapeSqlString(name)}'`)
    .join(', ')
  return `CREATE OR REPLACE FUNCTION "system".${quoteName(GUARD_DIGEST_FUNCTION)}() RETURNS text
LANGUAGE sql VOLATILE AS $sovrium_body$
  SELECT md5(coalesce(string_agg("n" || '=' || coalesce("v", ''), E'\\n' ORDER BY "n"), ''))
    FROM (
      SELECT "name" AS "n", "setting" AS "v" FROM pg_catalog.pg_settings
      UNION ALL
      SELECT "w" AS "n", current_setting("w", true) AS "v" FROM unnest(ARRAY[${names}]::text[]) AS "w"
    ) AS "s"
$sovrium_body$`
}

/**
 * The statement-level guard that runs first: it releases every session
 * advisory lock (one a trigger took in a write that was then refused never
 * reached the end function), then keeps the digest of the session's settings.
 */
export const guardStartFunctionDdl = (): string =>
  `CREATE OR REPLACE FUNCTION "system".${quoteName(GUARD_START_FUNCTION)}() RETURNS trigger
LANGUAGE plpgsql AS $sovrium_body$
DECLARE
  "owned" boolean;
BEGIN
  PERFORM pg_catalog.pg_advisory_unlock_all();
  SELECT "c"."relowner" = (SELECT "oid" FROM pg_catalog.pg_roles WHERE "rolname" = current_user)
    INTO "owned"
    FROM pg_catalog.pg_class "c"
   WHERE "c"."relnamespace" = pg_catalog.pg_my_temp_schema() AND "c"."relname" = '${GUARD_TABLE}';
  IF "owned" IS NULL THEN
    CREATE TEMPORARY TABLE ${GUARD_TABLE} ("depth" integer PRIMARY KEY, "digest" text NOT NULL)
      ON COMMIT DELETE ROWS;
  ELSIF NOT "owned" THEN
    RAISE EXCEPTION USING ERRCODE = '${TRIGGER_GUARD_SQLSTATE}',
      MESSAGE = format('${KEPT_SOMETHING_LITERAL}', TG_TABLE_NAME);
  END IF;
  INSERT INTO pg_temp.${GUARD_TABLE} ("depth", "digest")
    VALUES (pg_catalog.pg_trigger_depth(), "system".${quoteName(GUARD_DIGEST_FUNCTION)}())
    ON CONFLICT ("depth") DO UPDATE SET "digest" = EXCLUDED."digest";
  RETURN NULL;
END
$sovrium_body$`

/**
 * After the comparison, each secret handed to triggers is emptied for the
 * session and given back to the transaction: a trigger that copied it into
 * the session under its own name, with the same value, left the digest
 * unchanged, and the copy would otherwise outlive the write on that pooled
 * connection. The transaction keeps its own value for its later statements.
 */
const resetSecretStatements = (resetSettings: readonly string[]): string =>
  resetSettings
    .filter((name) => SETTING_NAME.test(name))
    .map((name) => {
      // sql-literal: ddl -- each name held to the setting-name pattern above
      const literal = `'${escapeSqlString(name)}'`
      return `  "secret" := coalesce(pg_catalog.current_setting(${literal}, true), '');
  PERFORM pg_catalog.set_config(${literal}, '', false);
  PERFORM pg_catalog.set_config(${literal}, "secret", true);
`
    })
    .join('')

/**
 * The statement-level guard that runs last: it releases every session advisory
 * lock, refuses the statement when a setting differs from the digest kept, or
 * when a large object or a temporary relation of the trigger role exists, then
 * empties for the session each setting of `resetSettings` (the secrets handed
 * to triggers) and gives it back to the transaction.
 */
export const guardEndFunctionDdl = (
  role: string,
  resetSettings: readonly string[] = []
): string => {
  // sql-literal: ddl -- the trigger role's name, quoted as an identifier, read back by to_regrole
  const fenced = escapeSqlString(quoteName(role))
  return `CREATE OR REPLACE FUNCTION "system".${quoteName(GUARD_END_FUNCTION)}() RETURNS trigger
LANGUAGE plpgsql AS $sovrium_body$
DECLARE
  "kept" text;
  "secret" text;
  "fenced" oid := pg_catalog.to_regrole('${fenced}');
BEGIN
  PERFORM pg_catalog.pg_advisory_unlock_all();
  IF pg_catalog.to_regclass('pg_temp.${GUARD_TABLE}') IS NOT NULL THEN
    SELECT "digest" INTO "kept" FROM pg_temp.${GUARD_TABLE} WHERE "depth" = pg_catalog.pg_trigger_depth();
    DELETE FROM pg_temp.${GUARD_TABLE} WHERE "depth" = pg_catalog.pg_trigger_depth();
  END IF;
  IF ("kept" IS NOT NULL AND "kept" IS DISTINCT FROM "system".${quoteName(GUARD_DIGEST_FUNCTION)}())
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_largeobject_metadata WHERE "lomowner" = "fenced")
     OR EXISTS (SELECT 1 FROM pg_catalog.pg_class
                 WHERE "relnamespace" = pg_catalog.pg_my_temp_schema() AND "relowner" = "fenced") THEN
    RAISE EXCEPTION USING ERRCODE = '${TRIGGER_GUARD_SQLSTATE}',
      MESSAGE = format('${KEPT_SOMETHING_LITERAL}', TG_TABLE_NAME);
  END IF;
${resetSecretStatements(resetSettings)}  RETURN NULL;
END
$sovrium_body$`
}

/** One of the two guard triggers on an app relation. */
export const createGuardTriggerDdl = (which: 'start' | 'end', relation: string): string =>
  which === 'start'
    ? `CREATE OR REPLACE TRIGGER ${quoteName(GUARD_START)} BEFORE INSERT OR UPDATE ON "public".${quoteName(relation)} FOR EACH STATEMENT EXECUTE FUNCTION "system".${quoteName(GUARD_START_FUNCTION)}()`
    : `CREATE OR REPLACE TRIGGER ${quoteName(GUARD_END)} AFTER INSERT OR UPDATE ON "public".${quoteName(relation)} FOR EACH STATEMENT EXECUTE FUNCTION "system".${quoteName(GUARD_END_FUNCTION)}()`

/** A guard function dropped, once no table carries a declared trigger. */
export const dropGuardFunctionDdl = (name: (typeof GUARD_FUNCTIONS)[number]): string =>
  `DROP FUNCTION IF EXISTS "system".${quoteName(name)}()`
