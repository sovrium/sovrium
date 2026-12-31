/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decryptToken as decryptTokenImpl } from '@/infrastructure/crypto/token-encrypt'
import type { ExecuteQueryFn } from './types'
import type {
  Connection,
  ConnectionToken,
} from '@/infrastructure/database/drizzle/schema/connection'

/**
 * Find a connection definition by name. JOINs are not needed here —
 * `system.connections.name` is the unique-ish lookup key (specs use
 * distinct names per test).
 */
export async function findConnectionByName(
  executeQuery: ExecuteQueryFn,
  name: string
): Promise<Connection | undefined> {
  // Alias snake_case columns to the camelCase names on the
  // `Connection` type. `pg` does not transform column names; `SELECT *`
  // would return `created_by_id` / `created_at` and the type cast
  // would silently drift.
  const result = await executeQuery(
    `SELECT
       id            AS "id",
       name          AS "name",
       provider      AS "provider",
       type          AS "type",
       credentials   AS "credentials",
       metadata      AS "metadata",
       created_by_id AS "createdById",
       created_at    AS "createdAt",
       updated_at    AS "updatedAt"
     FROM system.connections
     WHERE name = $1
     LIMIT 1`,
    [name]
  )
  return result.rows[0] as Connection | undefined
}

/**
 * Find the token row for a (connectionName, userId) pair. The returned
 * row's `access_token` and `refresh_token` columns contain the
 * encrypted envelope (`v1:{...}` / `v2:<keyId>:{...}`); use `decryptToken` to round-trip
 * back to plaintext.
 *
 * The SELECT explicitly aliases each snake_case column to the
 * camelCase name expected by the `ConnectionToken` type — `pg` does
 * NOT transform column names by default, so `SELECT t.*` would return
 * `user_id` keys and `tokenA.userId` would be undefined.
 */
export async function findTokenForUser(
  executeQuery: ExecuteQueryFn,
  connectionName: string,
  userId: string
): Promise<ConnectionToken | undefined> {
  const result = await executeQuery(
    `SELECT
       t.id              AS "id",
       t.connection_id   AS "connectionId",
       t.user_id         AS "userId",
       t.access_token    AS "accessToken",
       t.refresh_token   AS "refreshToken",
       t.expires_at      AS "expiresAt",
       t.created_at      AS "createdAt",
       t.updated_at      AS "updatedAt"
     FROM system.connection_tokens t
     JOIN system.connections c ON c.id = t.connection_id
     WHERE c.name = $1 AND t.user_id = $2
     LIMIT 1`,
    [connectionName, userId]
  )
  return result.rows[0] as ConnectionToken | undefined
}

/**
 * Count of token rows for a connection. Used by per-user-isolation
 * specs to assert that disconnecting one user doesn't drop another's
 * token (`countTokensForConnection` should still report the surviving
 * users' rows).
 * @public
 */
export async function countTokensForConnection(
  executeQuery: ExecuteQueryFn,
  connectionName: string
): Promise<number> {
  const result = await executeQuery(
    `SELECT COUNT(*)::int AS count FROM system.connection_tokens t
     JOIN system.connections c ON c.id = t.connection_id
     WHERE c.name = $1`,
    [connectionName]
  )
  return Number(result.rows[0]?.count ?? 0)
}

/**
 * The app-scoped token row for a connection, or `undefined` when there is none.
 *
 * `system.connection_app_tokens` is the single-row-per-connection store that
 * backs `scope: 'app'` connections — the shared credential an operator
 * authorizes once and every automation uses, including the ones with no user
 * context at all (cron, unauthenticated webhooks, approval-resume).
 *
 * ── Why the missing-table branch exists ────────────────────────────────────── A
 * database without the table would abort the test with a Postgres `relation ... does
 * not exist`, and the failure would read as a harness fault rather than as the missing
 * row a spec asks about. Translating ONLY undefined_table (SQLSTATE 42P01) into "no
 * row" makes such a failure land on the spec's own assertion —
 * `expect(row).toBeDefined()`.
 *
 * The translation is deliberately narrow: every other error propagates. A swallow wide
 * enough to hide a typo'd column or a permission failure would fail these specs for the
 * wrong reason.
 */
export interface ConnectionAppToken {
  readonly id: string
  readonly connectionId: string
  readonly accessToken: string
  readonly refreshToken: string | null
  readonly expiresAt: Date | null
}

/** Postgres SQLSTATE for "relation does not exist". */
const UNDEFINED_TABLE = '42P01'

const isMissingAppTokenTable = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false
  // `pg` puts SQLSTATE on `.code`; `bun:sql` puts it on `.errno`.
  const { code, errno } = error as { code?: unknown; errno?: unknown }
  if (code === UNDEFINED_TABLE || errno === UNDEFINED_TABLE) return true
  const message = error instanceof Error ? error.message : ''
  return /connection_app_tokens/.test(message) && /does not exist|no such table/i.test(message)
}

/**
 * The app-scoped token row for a connection, or `undefined` when the connection has
 * never been authorized — and also when the backing table does not exist (see {@link
 * ConnectionAppToken}). @public
 */
export async function findAppTokenForConnection(
  executeQuery: ExecuteQueryFn,
  connectionName: string
): Promise<ConnectionAppToken | undefined> {
  try {
    const result = await executeQuery(
      `SELECT
         t.id            AS "id",
         t.connection_id AS "connectionId",
         t.access_token  AS "accessToken",
         t.refresh_token AS "refreshToken",
         t.expires_at    AS "expiresAt"
       FROM system.connection_app_tokens t
       JOIN system.connections c ON c.id = t.connection_id
       WHERE c.name = $1
       LIMIT 1`,
      [connectionName]
    )
    return result.rows[0] as ConnectionAppToken | undefined
  } catch (error) {
    if (isMissingAppTokenTable(error)) return undefined
    throw error
  }
}

/**
 * Force the connection's app-scoped token to be already expired, so the next
 * injection has to take the refresh path.
 *
 * Returns `true` only when a row was actually updated. Specs assert that return value
 * as an explicit PRECONDITION rather than assuming it: a refresh spec whose token was
 * never expired would pass by taking the no-refresh path, proving nothing. It returns
 * `false` when there is no app token to expire. @public
 */
export async function expireAppTokenForConnection(
  executeQuery: ExecuteQueryFn,
  connectionName: string
): Promise<boolean> {
  try {
    const result = await executeQuery(
      `UPDATE system.connection_app_tokens
          SET expires_at = now() - interval '1 hour'
        WHERE connection_id = (SELECT id FROM system.connections WHERE name = $1)`,
      [connectionName]
    )
    return (result.rowCount ?? 0) > 0
  } catch (error) {
    if (isMissingAppTokenTable(error)) return false
    throw error
  }
}

/**
 * Rewrite an authorized app-scoped connection into the shape a PRE-UPGRADE
 * database has: its credential sitting in `system.connection_tokens` under the
 * `user_id` of the operator who clicked Connect, and NO row in
 * `system.connection_app_tokens`.
 *
 * It is the state of an installation that authorized an app-scoped connection before
 * app-token storage existed, and it cannot be reached by a SQL migration: `scope` lives
 * in app config, not in the database, so a migration cannot tell which connections are
 * app-scoped and which are per-user.
 *
 * The helper produces that state from EITHER side:
 *   - where the user-keyed row is already there, it only confirms it;
 *   - where the callback wrote the app row, the ciphertext is moved back down into the
 *     user-keyed row and the app row is dropped.
 *
 * The ciphertext is moved verbatim, never re-encrypted, so the row is
 * byte-identical to what the older build wrote.
 *
 * Returns `true` when the resulting state is exactly one user-keyed row and
 * zero app rows. Specs assert it as a precondition.
 * @public
 */
export async function degradeToPreUpgradeUserToken(
  executeQuery: ExecuteQueryFn,
  connectionName: string,
  userId: string
): Promise<boolean> {
  const appToken = await findAppTokenForConnection(executeQuery, connectionName)
  if (appToken !== undefined) {
    await executeQuery(
      `INSERT INTO system.connection_tokens
         (connection_id, user_id, access_token, refresh_token, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (connection_id, user_id) DO UPDATE
         SET access_token = EXCLUDED.access_token,
             refresh_token = EXCLUDED.refresh_token,
             expires_at = EXCLUDED.expires_at`,
      [
        appToken.connectionId,
        userId,
        appToken.accessToken,
        appToken.refreshToken,
        appToken.expiresAt,
      ]
    )
    await executeQuery(`DELETE FROM system.connection_app_tokens WHERE connection_id = $1`, [
      appToken.connectionId,
    ])
  }
  const userRows = await countTokensForConnection(executeQuery, connectionName)
  const appRow = await findAppTokenForConnection(executeQuery, connectionName)
  return userRows === 1 && appRow === undefined
}

/**
 * Re-export of the production decrypt function so specs can round-trip
 * an encrypted column value to plaintext for assertion-content checks.
 *
 * Specs may instead assert encrypted-at-rest properties without
 * decrypting:
 *   - that the column starts with a versioned envelope prefix (`v1:`/`v2:`)
 *   - that the column does NOT contain the plaintext access-token
 *     substring
 *
 * Both are valid; pick whichever expresses the test's intent more
 * directly.
 */
export const decryptToken = decryptTokenImpl
