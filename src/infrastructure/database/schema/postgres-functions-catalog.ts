/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the database functions step reads back from PostgreSQL's catalogue:
 * the definitions of everything in a context schema (its fingerprint), the
 * objects in one the engine never makes, and what a function role may do
 * beyond the fence. Every name reaches these queries as a bound value.
 */

import { createHash } from 'node:crypto'
import { Effect } from 'effect'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'

type Row = Readonly<Record<string, unknown>>

/** Whether a schema of this name exists. */
export const schemaExists = (
  tx: TransactionLike,
  schema: string
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(tx, `SELECT to_regnamespace($1) IS NOT NULL AS "present"`, [schema]).pipe(
    Effect.map((rows) => (rows[0] as Row | undefined)?.['present'] === true)
  )

/** Whether a database role of this name exists. */
export const roleExists = (
  tx: TransactionLike,
  role: string
): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(tx, `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1) AS "present"`, [
    role,
  ]).pipe(Effect.map((rows) => (rows[0] as Row | undefined)?.['present'] === true))

/**
 * The hash of everything a context schema holds, as the catalogue defines it:
 * each function's definition, owner and grants, each view's query and grants,
 * any other relation by name and kind, and the schema's own grants. Empty when
 * the schema does not exist.
 */
export const contextFingerprint = (
  tx: TransactionLike,
  schema: string
): Effect.Effect<string, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT coalesce(string_agg("def", E'\\n' ORDER BY "def"), '') AS "defs" FROM (
       SELECT 'f:' || pg_get_functiondef(p.oid) || ':' || pg_get_userbyid(p.proowner)
              || ':' || coalesce(array_to_string(p.proacl, ','), '') AS "def"
         FROM pg_proc p WHERE p.pronamespace = to_regnamespace($1)
       UNION ALL
       SELECT 'v:' || c.relname || ':' || pg_get_viewdef(c.oid)
              || ':' || coalesce(array_to_string(c.relacl, ','), '')
         FROM pg_class c WHERE c.relnamespace = to_regnamespace($1) AND c.relkind = 'v'
       UNION ALL
       SELECT 'o:' || c.relname || ':' || c.relkind::text
         FROM pg_class c WHERE c.relnamespace = to_regnamespace($1) AND c.relkind <> 'v'
       UNION ALL
       SELECT 's:' || coalesce(array_to_string(n.nspacl, ','), '')
         FROM pg_namespace n WHERE n.oid = to_regnamespace($1)
     ) AS "d"`,
    [schema]
  ).pipe(
    Effect.map((rows) =>
      createHash('sha256')
        .update(String((rows[0] as Row | undefined)?.['defs'] ?? ''))
        .digest('hex')
    )
  )

const RELATION_KINDS: Readonly<Record<string, string>> = {
  r: 'the table',
  p: 'the table',
  S: 'the sequence',
  i: 'the index',
  I: 'the index',
  m: 'the materialized view',
  c: 'the type',
  f: 'the foreign table',
  t: 'the table',
}

/**
 * The first object in a context schema that the engine never makes there (it
 * makes views and functions only), as a sentence names it, or `undefined`.
 */
export const handMadeObjectIn = (
  tx: TransactionLike,
  schema: string
): Effect.Effect<string | undefined, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT c.relname AS "name", c.relkind::text AS "kind" FROM pg_class c
      WHERE c.relnamespace = to_regnamespace($1) AND c.relkind <> 'v'
      ORDER BY c.relname LIMIT 1`,
    [schema]
  ).pipe(
    Effect.map((rows) => {
      const row = rows[0] as Row | undefined
      if (row === undefined) return undefined
      return `${RELATION_KINDS[String(row['kind'])] ?? 'the relation'} "${String(row['name'])}"`
    })
  )

/** The functions in a context schema: their name and the signature `DROP FUNCTION` takes. */
export const contextFunctions = (
  tx: TransactionLike,
  schema: string
): Effect.Effect<
  ReadonlyArray<{ readonly name: string; readonly signature: string }>,
  SQLExecutionError
> =>
  executeSQL(
    tx,
    `SELECT p.proname AS "name", p.oid::regprocedure::text AS "signature"
       FROM pg_proc p WHERE p.pronamespace = to_regnamespace($1) ORDER BY p.proname`,
    [schema]
  ).pipe(
    Effect.map((rows) =>
      (rows as readonly Row[]).map((row) => ({
        name: String(row['name']),
        signature: String(row['signature']),
      }))
    )
  )

/** The views in a context schema, by name. */
export const contextViews = (
  tx: TransactionLike,
  schema: string
): Effect.Effect<readonly string[], SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT c.relname AS "name" FROM pg_class c
      WHERE c.relnamespace = to_regnamespace($1) AND c.relkind = 'v' ORDER BY c.relname`,
    [schema]
  ).pipe(Effect.map((rows) => (rows as readonly Row[]).map((row) => String(row['name']))))

/** One column of a relation of `public`, and whether it is stored as a character type. */
export interface PublicColumn {
  readonly name: string
  readonly character: boolean
}

/** The columns a relation of `public` holds, in order. */
export const publicColumns = (
  tx: TransactionLike,
  relation: string
): Effect.Effect<readonly PublicColumn[], SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT a.attname AS "name", t.typcategory = 'S' AND t.typname <> 'text' AS "character"
       FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
      WHERE a.attrelid = to_regclass(format('public.%I', $1::text))
        AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    [relation]
  ).pipe(
    Effect.map((rows) =>
      (rows as readonly Row[]).map((row) => ({
        name: String(row['name']),
        character: row['character'] === true,
      }))
    )
  )

/** The names of `names` that PostgreSQL provides in `pg_catalog`, whatever the arguments. */
export const catalogFunctionNames = (
  tx: TransactionLike,
  names: readonly string[]
): Effect.Effect<readonly string[], SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT DISTINCT p.proname AS "name" FROM pg_proc p
      WHERE p.pronamespace = 'pg_catalog'::regnamespace
        AND p.proname IN (SELECT jsonb_array_elements_text($1::text::jsonb))
      ORDER BY p.proname`,
    [JSON.stringify(names)]
  ).pipe(Effect.map((rows) => (rows as readonly Row[]).map((row) => String(row['name']))))

/** Whether the role the app connects with may create roles. */
export const mayCreateRoles = (tx: TransactionLike): Effect.Effect<boolean, SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT (rolsuper OR rolcreaterole) AS "allowed" FROM pg_roles WHERE rolname = current_user`
  ).pipe(Effect.map((rows) => (rows[0] as Row | undefined)?.['allowed'] === true))

/** The database's name and whether its server takes membership options (PostgreSQL 16+). */
export const serverFacts = (
  tx: TransactionLike
): Effect.Effect<
  { readonly database: string; readonly membershipOptions: boolean },
  SQLExecutionError
> =>
  executeSQL(
    tx,
    `SELECT current_database() AS "database",
            current_setting('server_version_num')::int >= 160000 AS "options"`
  ).pipe(
    Effect.map((rows) => {
      const row = rows[0] as Row | undefined
      return {
        database: String(row?.['database'] ?? ''),
        membershipOptions: row?.['options'] === true,
      }
    })
  )

const ATTRIBUTES: ReadonlyArray<readonly [string, string]> = [
  ['rolsuper', 'SUPERUSER'],
  ['rolcreatedb', 'CREATEDB'],
  ['rolcreaterole', 'CREATEROLE'],
  ['rolcanlogin', 'LOGIN'],
  ['rolreplication', 'REPLICATION'],
  ['rolbypassrls', 'BYPASSRLS'],
]

/**
 * What a role can write or create, as the clause of the start's refusal, or
 * `undefined`: a relation or a sequence it can write, a schema it can create
 * objects in, or the database it can create schemas in. A trigger runs inside
 * a write transaction, so any of these is live for the trigger role. The
 * sessions' temporary schemas and the toast ones are no one's to be fenced
 * out of.
 */
const writesBeyondTheFence = (
  tx: TransactionLike,
  role: string
): Effect.Effect<string | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    const writable = (yield* executeSQL(
      tx,
      `SELECT n.nspname || '.' || c.relname AS "name" FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND left(n.nspname, 8) NOT IN ('pg_temp_', 'pg_toast')
          AND CASE WHEN c.relkind = 'S'
                THEN has_sequence_privilege($1, c.oid, 'USAGE, UPDATE')
                ELSE has_table_privilege($1, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
                  OR has_any_column_privilege($1, c.oid, 'INSERT, UPDATE')
              END
        ORDER BY 1 LIMIT 1`,
      [role]
    ))[0] as Row | undefined
    if (writable !== undefined) return `can write "${String(writable['name'])}"`
    const schema = (yield* executeSQL(
      tx,
      `SELECT n.nspname AS "name" FROM pg_namespace n
        WHERE left(n.nspname, 8) NOT IN ('pg_temp_', 'pg_toast') AND has_schema_privilege($1, n.oid, 'CREATE')
        ORDER BY 1 LIMIT 1`,
      [role]
    ))[0] as Row | undefined
    if (schema !== undefined) return `can create objects in the schema "${String(schema['name'])}"`
    const database = (yield* executeSQL(
      tx,
      `SELECT has_database_privilege($1, current_database(), 'CREATE') AS "creates"`,
      [role]
    ))[0] as Row | undefined
    return database?.['creates'] === true ? 'can create schemas in this database' : undefined
  })

/**
 * What a fenced role may do beyond the fence, as the clause of the start's
 * refusal, or `undefined`: an attribute it must not have, a role it is a
 * member of, or a relation it can read outside its context schema,
 * `pg_catalog` and `information_schema`; and, with `writes` (the trigger
 * role, whose functions run inside a write), a relation or a sequence it can
 * write, a schema it can create objects in, and the database it can create
 * schemas in. Not read: the `TRIGGER` and `REFERENCES` privileges on a
 * relation, and a parameter a superuser granted it by hand. A function role's
 * call is read-only, so its writes are not read.
 */
export const widerThanTheFence = (
  tx: TransactionLike,
  role: string,
  context: string,
  writes = false
): Effect.Effect<string | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    const attributes = (yield* executeSQL(
      tx,
      `SELECT rolsuper, rolcreatedb, rolcreaterole, rolcanlogin, rolreplication, rolbypassrls
         FROM pg_roles WHERE rolname = $1`,
      [role]
    ))[0] as Row | undefined
    const attribute = ATTRIBUTES.find(([column]) => attributes?.[column] === true)
    if (attribute !== undefined) return `has the ${attribute[1]} attribute`
    const membership = (yield* executeSQL(
      tx,
      `SELECT r.rolname AS "name" FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.roleid
        WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = $1) ORDER BY r.rolname LIMIT 1`,
      [role]
    ))[0] as Row | undefined
    if (membership !== undefined) return `is a member of "${String(membership['name'])}"`
    const readable = (yield* executeSQL(
      tx,
      `SELECT n.nspname || '.' || c.relname AS "name" FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
          AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname <> $2
          AND has_table_privilege($1, c.oid, 'SELECT')
        ORDER BY 1 LIMIT 1`,
      [role, context]
    ))[0] as Row | undefined
    if (readable !== undefined) return `can read "${String(readable['name'])}"`
    return writes ? yield* writesBeyondTheFence(tx, role) : undefined
  })
