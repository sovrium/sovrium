/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text of every statement the database functions step writes, and of a
 * call. Pure: each takes validated names and spellings and returns one
 * statement, which the step runs through `executeSingleStatement`.
 *
 * Every identifier is checked against the name rule and written between double
 * quotes; a type is written as `postgres.functions` validated it (the grammar
 * of `postgres.columns`); a body is written between dollar quotes whose tag it
 * does not contain, so it cannot close its own quoting; a comment is the one
 * literal, escaped. No request value, record value or environment value is
 * ever written into these texts: a call's arguments are bound parameters.
 */

import { createHash } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'
import { escapeSqlString } from '@/domain/kernel/sql/sql-formatting'
import { isPostgresTypeSpelling } from '@/domain/models/app/postgres/postgres-validation'
import type { PostgresFunction } from '@/domain/models/app/postgres'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** A name the engine writes into DDL: lower-case, at most 63 characters. */
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/

/** `name` between double quotes, after the name rule; a name outside it is a defect of the caller. */
export const quoteName = (name: string): string => {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`Refusing to write "${name}" as a database name: it breaks the name rule.`)
  }
  return `"${name}"`
}

/** A type as validate accepted it: one type name, maybe numbers in parentheses or `[]` after it. */
const typeSpelled = (type: string): string => {
  if (!isPostgresTypeSpelling(type)) {
    throw new Error(`Refusing to write "${type}" as a type: it breaks the type grammar.`)
  }
  return type
}

/** The first `length` hex digits of the hash of `parts`: how the engine names its roles and schemas. */
export const hex = (parts: readonly string[], length: number): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, length)

/**
 * The database role that runs an app role's functions: one per database and
 * app role, so two apps on one server never share one.
 */
export const functionRoleName = (database: string, appRole: string): string =>
  `sovrium_${hex([database, appRole], 16)}`

/** The schema holding an app role's views and functions. */
export const functionContextName = (appRole: string): string => `sovrium_fn_${hex([appRole], 12)}`

/** The schema holding the functions no role calls: owned by the app's role, callable by nobody. */
export const INTERNAL_FUNCTION_CONTEXT = 'sovrium_fn_internal'

/** A dollar-quote tag the body does not contain: `sovrium_body`, then `sovrium_body_1`, … */
export const dollarTagFor = (body: string, attempt = 0): string => {
  const tag = attempt === 0 ? 'sovrium_body' : `sovrium_body_${String(attempt)}`
  return body.includes(`$${tag}$`) ? dollarTagFor(body, attempt + 1) : tag
}

/** The argument types of a function, as its signature names it in `ALTER` and `DROP`. */
export const signatureOf = (
  declared: Pick<PostgresFunction, 'name' | 'arguments'>,
  context: string
): string =>
  `${quoteName(context)}.${quoteName(declared.name)}(${(declared.arguments ?? [])
    .map((argument) => argument.type)
    .join(', ')})`

const returnsClause = (declared: PostgresFunction): string =>
  typeof declared.returns === 'string'
    ? `RETURNS ${declared.returns}`
    : `RETURNS TABLE(${declared.returns.table
        .map((column) => `${quoteName(column.name)} ${column.type}`)
        .join(', ')})`

/**
 * `CREATE FUNCTION` in `context`, `SECURITY DEFINER` with a fixed search path:
 * an unqualified name in the body is the context's view, and nothing it calls
 * can change its role. `contextOnPath: false` leaves the context off the path,
 * for a trigger function: its context holds no view and nothing it may call,
 * and PostgreSQL then names it qualified (`<context>.<name>()`) in the context
 * of an error, which is how a failure inside a declared trigger is told apart.
 */
export const createFunctionDdl = (
  declared: PostgresFunction,
  context: string,
  options: { readonly contextOnPath?: boolean } = {}
): string => {
  const tag = dollarTagFor(declared.body)
  const parameters = (declared.arguments ?? [])
    .map((argument) => `${quoteName(argument.name)} ${argument.type}`)
    .join(', ')
  return [
    `CREATE FUNCTION ${quoteName(context)}.${quoteName(declared.name)}(${parameters})`,
    returnsClause(declared),
    `LANGUAGE ${declared.language}`,
    (declared.volatility ?? 'stable').toUpperCase(),
    'SECURITY DEFINER',
    options.contextOnPath === false
      ? 'SET search_path = pg_catalog, pg_temp'
      : `SET search_path = pg_catalog, ${quoteName(context)}, pg_temp`,
    `AS $${tag}$${declared.body}$${tag}$`,
  ].join('\n')
}

/** A function made over to its context's role, which then runs it. */
export const functionOwnerDdl = (
  declared: Pick<PostgresFunction, 'name' | 'arguments'>,
  context: string,
  role: string
): string => `ALTER FUNCTION ${signatureOf(declared, context)} OWNER TO ${quoteName(role)}`

export const revokeFunctionFromPublicDdl = (
  declared: Pick<PostgresFunction, 'name' | 'arguments'>,
  context: string
): string => `REVOKE ALL ON FUNCTION ${signatureOf(declared, context)} FROM PUBLIC`

/** A column a context view selects; a character column (`varchar`) is read as `text`. */
export interface ContextViewColumn {
  readonly name: string
  readonly character: boolean
}

const selected = (column: ContextViewColumn): string =>
  column.character
    ? `${quoteName(column.name)}::text AS ${quoteName(column.name)}`
    : quoteName(column.name)

/**
 * A context view: the table's readable columns, live records only. `columns`
 * are those the table holds AND the role reads, a character column read as
 * `text`, the type a function declares for text; `softDeleted` whether the
 * table has a deletion time to leave the trash out by.
 */
export const createContextViewDdl = (input: {
  readonly context: string
  readonly view: string
  readonly relation: string
  readonly columns: readonly ContextViewColumn[]
  readonly softDeleted: boolean
}): string =>
  [
    `CREATE VIEW ${quoteName(input.context)}.${quoteName(input.view)} AS SELECT`,
    input.columns.map(selected).join(', '),
    `FROM "public".${quoteName(input.relation)}`,
    ...(input.softDeleted ? ['WHERE "deleted_at" IS NULL'] : []),
  ].join(' ')

export const grantViewDdl = (context: string, view: string, role: string): string =>
  `GRANT SELECT ON ${quoteName(context)}.${quoteName(view)} TO ${quoteName(role)}`

/** The role, with none of the attributes that would step around the fence. */
export const createFunctionRoleDdl = (role: string): string =>
  `CREATE ROLE ${quoteName(role)} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`

export const commentRoleDdl = (role: string, database: string, appRole: string): string =>
  // sql-literal: ddl -- COMMENT ON takes a literal, never a parameter; the text is the operator's database and role names
  `COMMENT ON ROLE ${quoteName(role)} IS '${escapeSqlString(`Sovrium: runs the database functions of the role "${appRole}" in the database "${database}"`)}'`

/**
 * The app's own role made a member of the function role, so it can own
 * objects for it and switch to it for a call: with `SET` and without
 * `INHERIT` (PostgreSQL 16 and later), so it never reads with its rights.
 */
export const grantMembershipDdl = (role: string, withOptions: boolean): string =>
  `GRANT ${quoteName(role)} TO CURRENT_USER${withOptions ? ' WITH INHERIT FALSE, SET TRUE' : ''}`

/** A context schema; PostgreSQL only, so another engine is a defect of the caller. */
export const createContextDdl = (context: string, dialect: DatabaseDialect): string => {
  if (!(dialect === 'postgres')) {
    throw new Error(
      'Refusing to write a schema of database functions for an engine other than PostgreSQL.'
    )
  }
  return `CREATE SCHEMA ${quoteName(context)}`
}

export const commentContextDdl = (context: string, appRole: string | undefined): string =>
  // sql-literal: ddl -- COMMENT ON takes a literal, never a parameter; the text is the app role's name
  `COMMENT ON SCHEMA ${quoteName(context)} IS '${escapeSqlString(
    appRole === undefined
      ? 'Sovrium: the database functions no role calls'
      : `Sovrium: the database functions of the role "${appRole}"`
  )}'`

export const grantSchemaDdl = (
  context: string,
  role: string,
  privilege: 'USAGE' | 'CREATE'
): string => `GRANT ${privilege} ON SCHEMA ${quoteName(context)} TO ${quoteName(role)}`

export const revokeSchemaCreateDdl = (context: string, role: string): string =>
  `REVOKE CREATE ON SCHEMA ${quoteName(context)} FROM ${quoteName(role)}`

export const dropContextDdl = (context: string): string =>
  `DROP SCHEMA IF EXISTS ${quoteName(context)} RESTRICT`

export const dropOwnedDdl = (role: string): string => `DROP OWNED BY ${quoteName(role)}`

export const dropRoleDdl = (role: string): string => `DROP ROLE IF EXISTS ${quoteName(role)}`

/** The most rows a call answers; one more is read to tell whether there were more. */
export const CALL_MAX_ROWS = 1000

/**
 * A call: each argument a bound parameter, sent as text and cast to its
 * declared type, so no value is ever written into the statement. A function
 * returning rows is read one row past {@link CALL_MAX_ROWS}, to tell whether
 * there were more.
 */
export const callSql = (
  declared: Pick<PostgresFunction, 'name' | 'arguments' | 'returns'>,
  context: string,
  values: readonly (string | null)[]
): SQL => {
  const parameters = sql.join(
    (declared.arguments ?? []).map(
      (argument, index) =>
        // sql-literal: ddl -- a declared type, held to the type grammar by typeSpelled; a type cannot be a parameter
        sql`${values[index] ?? null}::text::${sql.raw(typeSpelled(argument.type))}`
    ),
    sql`, `
  )
  const call = sql`${sql.identifier(context)}.${sql.identifier(declared.name)}(${parameters})`
  return typeof declared.returns === 'string'
    ? sql`SELECT to_jsonb(${call}) AS "result"`
    : sql`SELECT jsonb_build_object(${sql.join(
        declared.returns.table.map(
          (column) => sql`${column.name}::text, "r".${sql.identifier(column.name)}`
        ),
        sql`, `
        // sql-literal: number -- the row cap, a module constant
      )}) AS "row" FROM ${call} AS "r" LIMIT ${sql.raw(String(CALL_MAX_ROWS + 1))}`
}

/** One argument value cast to its type, read on its own so a value the type refuses is named. */
export const castSql = (value: string | null, type: string): SQL =>
  // sql-literal: ddl -- a declared type, held to the type grammar by typeSpelled; a type cannot be a parameter
  sql`SELECT ${value}::text::${sql.raw(typeSpelled(type))} AS "value"`
