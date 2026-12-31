/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type Column, type SQL } from 'drizzle-orm'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Dialect-aware runtime SQL fragments for the dynamic records/forms CRUD layer.
 *
 * These are the small per-dialect SQL idioms that recur inside hand-written
 * `sql` template queries — the auth-table and system-table references —
 * centralized so CRUD callsites stay dialect-agnostic.
 */

/**
 * A Better Auth table reference on `dialect`.
 *
 * - PostgreSQL: `auth.<name>` — the table lives in the dedicated `auth` schema.
 * - SQLite: `auth_<name>` — SQLite has no schemas, so the schema namespace is a
 *   flat table-name prefix (`authTable` / `sqliteTableCreator`), matching the
 *   `schema-sqlite/` mirror.
 *
 * Use this inside `sql` fragments that hand-write a query against an auth
 * table (joins, GDPR erasure deletes, …).
 *
 * @param name - the bare Better Auth table name (`user`, `session`, `account`, …)
 */
export const authTableRefOn = (dialect: DatabaseDialect, name: string) =>
  dialect === 'sqlite' ? sql.raw(`auth_${name}`) : sql.raw(`auth.${name}`)

/**
 * The SQLite physical table name for a `system`-namespaced table.
 *
 * SQLite has no schemas, so the `system` namespace is a flat table-name prefix
 * (`systemTable` / `sqliteTableCreator`), matching the `schema-sqlite/` mirror.
 *
 * Exported so catalog probes (`sqlite_master`) derive the physical name from the
 * SAME rule {@link systemTableRefOn} uses to write the query — a probe that
 * re-spelled the prefix would silently report "table absent" the day the rule
 * changed, and a caller guarding a DELETE on that answer would skip the delete
 * instead of failing loudly.
 *
 * @param name - the bare system table name (`user_access`, …)
 */
export const sqliteSystemTableName = (name: string) => `system_${name}`

/**
 * A `system`-namespaced table reference on `dialect`.
 *
 * - PostgreSQL: `system."<name>"` — the table lives in the dedicated `system`
 *   schema.
 * - SQLite: `system_<name>` — see {@link sqliteSystemTableName}.
 *
 * Use this inside `sql` fragments that hand-write a query against an internal
 * platform table (the GDPR erasure sweep over the form-submission ledger, …).
 * Same rationale as {@link authTableRefOn}.
 *
 * @param name - the bare system table name (`form_submissions`, …)
 */
export const systemTableRefOn = (dialect: DatabaseDialect, name: string) =>
  dialect === 'sqlite' ? sql.raw(sqliteSystemTableName(name)) : sql.raw(`system."${name}"`)

/**
 * The current instant for a timestamp column: PostgreSQL's `now()` for a
 * `timestamptz`, this process's clock bound as epoch milliseconds for SQLite's
 * `integer(mode: 'timestamp_ms')`.
 */
export const nowTimestampOn = (dialect: DatabaseDialect): SQL =>
  dialect === 'sqlite' ? sql`${Date.now()}` : sql`now()`

/**
 * An instant bound as a timestamp column stores it: the `Date` itself on
 * PostgreSQL, its epoch milliseconds on SQLite (bun:sqlite refuses to bind a
 * `Date`: the statement fails with a `TypeError`).
 */
export const bindInstantOn = (dialect: DatabaseDialect, date: Readonly<Date>): SQL =>
  dialect === 'sqlite' ? sql`${date.getTime()}` : sql`${date}`

/**
 * JSON text already serialised, bound as one parameter: cast once to `jsonb`
 * on PostgreSQL (`::text::jsonb`, so bun:sql cannot encode it a second time, as
 * a string), the text itself on SQLite.
 */
export const bindJsonTextOn = (dialect: DatabaseDialect, json: string): SQL =>
  dialect === 'sqlite' ? sql`${json}` : sql`${json}::text::jsonb`

/**
 * A value for a Drizzle JSON column write: on SQLite the value itself, which
 * the `text(mode: 'json')` column encodes once; on PostgreSQL its JSON bound
 * through {@link bindJsonTextOn}, since the stock `jsonb` column would encode it
 * a second time.
 */
export const jsonColumnValueOn = (dialect: DatabaseDialect, value: unknown): unknown =>
  dialect === 'sqlite' ? value : bindJsonTextOn(dialect, JSON.stringify(value))

/** A JSON object key a path may name: a plain identifier, so it is safe to inline. */
const JSON_PATH_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * The value at a nested key path of a JSON column, as text on both engines (a
 * JSON number reads as its digits).
 *
 * - PostgreSQL: `(column -> 'a' ->> 'b')`.
 * - SQLite: `CAST(json_extract(column, '$.a.b') AS TEXT)`.
 *
 * Every key is inlined into the statement, so each must be a plain identifier;
 * any other key throws. The keys come from code, never from a caller's input.
 */
export const jsonTextAtOn = (
  dialect: DatabaseDialect,
  column: SQL | Column,
  path: readonly [string, ...string[]]
): SQL<string | null> => {
  const invalid = path.find((key) => !JSON_PATH_KEY.test(key))
  if (invalid !== undefined) {
    throw new Error(`jsonTextAt: key "${invalid}" is not a plain identifier`)
  }
  if (dialect === 'sqlite') {
    // sql-literal: keyword -- every key is checked to be a plain identifier above.
    return sql`CAST(json_extract(${column}, ${sql.raw(`'$.${path.join('.')}'`)}) AS TEXT)`
  }
  const steps = path.map((key) => `'${key}'`)
  const through = steps
    .slice(0, -1)
    .map((step) => ` -> ${step}`)
    .join('')
  // sql-literal: keyword -- every key is checked to be a plain identifier above.
  return sql`(${column}${sql.raw(`${through} ->> ${steps.at(-1) ?? ''}`)})`
}

/**
 * The conflict target of a unique key the customer organisation joins. The key
 * holds one row per organisation, and one for rows of no organisation:
 * PostgreSQL declares it over the bare column with `NULLS NOT DISTINCT`, while
 * SQLite, which has no such clause, indexes `coalesce(organization_id, '')`. A
 * target must name the key as it was declared, or the engine refuses the write.
 */
export const organizationKeyTargetOn = <C extends Column, O extends Column>(
  dialect: DatabaseDialect,
  columns: readonly C[],
  organizationId: O
): (C | O)[] => [
  ...columns,
  dialect === 'sqlite'
    ? // eslint-disable-next-line sovrium/no-double-assertion -- SQLite's `target` accepts an expression; the shared typing is PostgreSQL's, which names columns only
      (sql`coalesce(${sql.identifier(organizationId.name)}, '')` as unknown as O)
    : organizationId,
]
