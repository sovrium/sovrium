/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-dialect seed helper for the `user_access` junction table.
 *
 * Row-level-permission specs seed scope grants directly with raw SQL, and that
 * INSERT is the one thing that keeps a row-level `@regression` workflow out of
 * `eachDialect`: a plain one is Postgres-only in three independent ways, and a bare `eachDialect` wrapper fails at the first INSERT
 * rather than at an assertion
 * (`docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`).
 *
 * The three divergences, all sourced from
 * `src/infrastructure/database/schema/user-access-table.ts`:
 *
 * | Concern      | Postgres                          | SQLite                        |
 * |--------------|-----------------------------------|-------------------------------|
 * | Table name   | `"system"."user_access"` (schema)  | `system_user_access` (flat)   |
 * | `record_ids` | `TEXT[]` → `ARRAY['c1','c2']`      | `TEXT` holding a JSON array   |
 * | `id`         | `UUID DEFAULT gen_random_uuid()`   | `TEXT PRIMARY KEY`, NO default|
 * | `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | `integer NOT NULL`, NO default |
 *
 * The `id` asymmetry is the easiest to miss: SQLite's mirror deliberately omits
 * a default because IDs are application-populated, so an INSERT that relies on
 * Postgres' `gen_random_uuid()` raises a NOT NULL violation on SQLite. This
 * helper always supplies an explicit `id` on SQLite and lets Postgres use its
 * own default, so neither dialect is special-cased at the call site.
 *
 * `created_at` needs the same treatment, for a subtler reason. Two creation paths exist for this
 * table and they DISAGREE on SQLite:
 *
 *   - the runtime DDL (`schema/user-access-table.ts`) declares
 *     `DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)`, and
 *   - the Drizzle migration (`drizzle/sqlite/0000_*.sql`) declares a bare
 *     `created_at integer NOT NULL` with no DB-side default.
 *
 * The migration wins: it runs first, so the runtime `CREATE TABLE IF NOT EXISTS` is a no-op and its
 * default never takes effect. Drizzle's `$defaultFn(() => new Date())` in
 * `schema-sqlite/user-access.ts` is an APPLICATION-side default, so it only fires for inserts made
 * through Drizzle. Net effect: any raw-SQL insert into this table succeeds on Postgres (real
 * DB-side `NOW()`) and fails on SQLite with `NOT NULL constraint failed:
 * system_user_access.created_at`. This helper supplies the timestamp explicitly so specs do not
 * depend on which path created the table.
 *
 * Scope: seeding only. Reading `user_access` back is the production code's job
 * (`data-source-repository-live.ts` normalizes the `TEXT[]` vs JSON-TEXT split
 * in `toRecordIdList`) — specs assert through the API, never by re-parsing the
 * column.
 */

import type { DatabaseDialect } from './dialect-parameterize'

/** A single scope grant to seed. Mirrors the table's business columns. */
export type UserAccessGrant = {
  /** Better Auth user id the grant belongs to. */
  readonly userId: string
  /** Table the grant scopes, validated against `auth.scopeTables` at insert. */
  readonly tableSlug: string
  /** Non-empty list of record ids the user may reach. */
  readonly recordIds: readonly string[]
  /** App-defined role from `auth.roles`. */
  readonly role: string
  /**
   * Explicit primary key. Only consumed on SQLite, whose mirror has no default.
   * Pass one when a spec needs a stable id; otherwise a UUID is generated.
   */
  readonly id?: string
  /**
   * Explicit `created_at` as epoch milliseconds. Only consumed on SQLite, whose
   * migration-created column has no DB-side default. Pass one when a spec asserts
   * on grant ordering; otherwise `Date.now()` is used.
   */
  readonly createdAtMs?: number
}

/** Single-quoted SQL string literal with quote-doubling. */
const quote = (value: string): string => `'${value.replaceAll("'", "''")}'`

/**
 * Build a dialect-appropriate `INSERT` for one `user_access` scope grant.
 *
 * Use inside an `eachDialect` block so a single spec body seeds correctly on
 * both engines:
 *
 * ```ts
 * eachDialect('…', (dialect) => {
 *   test('…', async ({ executeQuery }) => {
 *     await executeQuery([
 *       userAccessInsert(dialect, {
 *         userId: user.id,
 *         tableSlug: 'clients',
 *         recordIds: ['c1'],
 *         role: 'customer-admin',
 *       }),
 *     ])
 *   })
 * })
 * ```
 */
export const userAccessInsert = (dialect: DatabaseDialect, grant: UserAccessGrant): string => {
  const { userId, tableSlug, recordIds, role } = grant

  if (dialect === 'sqlite') {
    // Neither `id` nor `created_at` has a usable DB-side default on SQLite (see
    // the header note on the two disagreeing creation paths) — supply both.
    const id = grant.id ?? crypto.randomUUID()
    const createdAt = grant.createdAtMs ?? Date.now()
    return (
      `INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at) VALUES (` +
      `${quote(id)}, ${quote(userId)}, ${quote(tableSlug)}, ` +
      `${quote(JSON.stringify(recordIds))}, ${quote(role)}, ${createdAt})`
    )
  }

  // Postgres: omit `id` so `gen_random_uuid()` applies; `record_ids` is a real array.
  const arrayLiteral = `ARRAY[${recordIds.map(quote).join(', ')}]`
  return (
    `INSERT INTO system.user_access (user_id, table_slug, record_ids, role) VALUES (` +
    `${quote(userId)}, ${quote(tableSlug)}, ${arrayLiteral}, ${quote(role)})`
  )
}
