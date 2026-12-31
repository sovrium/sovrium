/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defaultDialect } from './default-database'
import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'

/**
 * Physical name of the Better Auth account table on the active dialect.
 *
 * PostgreSQL namespaces it as `auth."user"` (quoted — `user` is a reserved
 * word); SQLite has no schema concept, so the `auth` namespace is a flat
 * `auth_` table prefix and the same table is `auth_user`. Mirrors the
 * production selector `authUsersTable()` in
 * `src/infrastructure/database/drizzle/dialect-schema.ts`.
 */
const accountsTable = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? 'auth_user' : 'auth."user"'

/**
 * Seed N accounts DIRECTLY into the auth table, bypassing `/api/auth/sign-up/email`.
 *
 * THE ROAD AROUND SIGN-UP. This is the harness's way to put accounts in an app without
 * anyone signing up, which is what a spec needs when it boots with sign-up closed
 * (`auth.allowSignUp: false`, or the engine's own default through
 * `startServerWithSchema(schema, { authPolicy: 'engine' })` — see `./auth-policy`),
 * where `signUp` / `createAuthenticated*` are refused. The rows are directory rows: an
 * account that must SIGN IN under closed sign-up comes from the `AUTH_ADMIN_*`
 * bootstrap or an admin's `create-user` / invitation instead.
 *
 * WHY THIS EXISTS — and why signing up in a loop is the wrong tool above ~20
 * accounts. `/api/auth/sign-up/email` is rate-limited to **20 requests per
 * window** (`auth-route-utils.ts`, `maxRequests: 20`), so a spec seeding 26+
 * accounts to get past a 25-row page 429s on the 21st sign-up. Deterministically,
 * not flakily: it fails identically when the spec runs alone.
 *
 * That trap is structural for directory specs — the interesting behaviour
 * (pagination, sorting, a cap) only becomes observable ABOVE the page size, which
 * is above the rate limit. Hence a helper rather than a note.
 *
 * Two alternatives do not serve here:
 *
 * - **`RATE_LIMIT_WINDOW_SECONDS=1` + pacing the loop.** The documented test
 *   escape hatch, but it makes the spec timing-dependent: whether 20 sign-ups
 *   land inside one shortened window depends on how fast password hashing runs
 *   on the machine. Trading a deterministic failure for a flaky one is a bad
 *   trade.
 * - **The admin create-user endpoint.** A *different* limiter, but a tighter
 *   one — 10 requests per **1-second sliding** window (`ADMIN_CONFIG`). Worse.
 *
 * WHAT THESE ROWS ARE. Directory-shaped, not sign-in-shaped: there is no
 * `auth.account` credential row, so a seeded account **cannot sign in**. That is
 * the right trade for read-side specs (list, page, sort, search, export) and the
 * wrong one for anything exercising authentication — use `signUp` for those, and
 * stay under the limit.
 *
 * Columns: `id` / `name` / `email` are the only NOT NULL columns without a
 * default. `role` is nullable in the table but the directory response schema
 * requires a non-empty string, so it is always written.
 *
 * @param count - how many accounts to create
 * @param opts.prefix - email/name stem; emails are `<prefix>-NN@example.com`,
 *   zero-padded so lexical order matches insertion order (a sort spec asserting
 *   `[...emails].sort()` needs `-09` to precede `-10`)
 * @param opts.role - role written to every row (default `member`)
 * @param opts.dialect - defaults to the harness default (`./default-database`)
 * @returns the seeded emails, in insertion order
 */
export async function seedDirectoryAccounts(
  executeQuery: ExecuteQueryFn,
  count: number,
  opts: {
    readonly prefix?: string
    readonly role?: string
    readonly dialect?: DatabaseDialect
  } = {}
): Promise<readonly string[]> {
  const prefix = opts.prefix ?? 'seeded'
  const role = opts.role ?? 'member'
  const dialect = opts.dialect ?? defaultDialect()
  const table = accountsTable(dialect)
  const marks = dialect === 'sqlite' ? '?, ?, ?, ?' : '$1, $2, $3, $4'
  const pad = String(count - 1).length

  const accounts = Array.from({ length: count }, (_, i) => {
    const n = String(i).padStart(pad, '0')
    return {
      id: `${prefix}-id-${n}`,
      name: `${prefix} User ${n}`,
      email: `${prefix}-${n}@example.com`,
    }
  })

  // One statement per row rather than a single multi-VALUES INSERT: the
  // `executeQuery` fixture accepts either, and per-row keeps the failure message
  // pointing at the offending account instead of the whole batch.
  for (const account of accounts) {
    await executeQuery(`INSERT INTO ${table} (id, name, email, role) VALUES (${marks})`, [
      account.id,
      account.name,
      account.email,
      role,
    ])
  }

  return accounts.map((a) => a.email)
}
