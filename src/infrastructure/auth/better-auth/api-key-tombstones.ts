/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The trace a self-service API key leaves once it stops working.
 *
 * The API-key plugin DELETES a key's row when it is revoked, and when it has
 * expired (on presentation, and in a sweep any key route runs). Either way its
 * owner could no longer tell which of her clients still holds a dead key. So
 * before a row goes, its identity is copied into `auth.api_key_tombstone`: the
 * id it had, its name, its first characters, its hash, why it stopped and
 * when. Each later request presenting it counts against the trace, exactly
 * (one UPDATE per refused request, no throttle), with the time of the last.
 *
 * A trace lives {@link TOMBSTONE_RETENTION_DAYS} days, an engine constant: past
 * that, it is deleted before anything reads or counts it, and the daily sweep
 * removes the rest. A key that never existed has no trace, so presenting one
 * records nothing for anybody. Deleting the account deletes its traces
 * (`ON DELETE CASCADE`). No activity event is written for a refused key.
 *
 * Every statement is plain SQL over both engines: an instant is bound in the
 * column's own storage, milliseconds on SQLite, an instant on PostgreSQL.
 */

import { sql, type SQL } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { RevokedApiKey } from '@/domain/models/api/auth/api-keys'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'

/** How long a dead key's trace is kept. Not configurable: a schema key or an env var would be a knob nobody needs. */
export const TOMBSTONE_RETENTION_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

const tombstones = (dialect: Dialect): SQL => dialect.sql.authTableRef('api_key_tombstone')
const apiKeys = (dialect: Dialect): SQL => dialect.sql.authTableRef('api_key')

/** An instant as the column stores it. */
const instant = (dialect: Dialect, at: Readonly<Date>): SQL =>
  dialect.kind === 'sqlite' ? sql`${at.getTime()}` : sql`${at.toISOString()}::timestamptz`

const cutoffOf = (now: Readonly<Date>): Date =>
  new Date(now.getTime() - TOMBSTONE_RETENTION_DAYS * DAY_MS)

const run = (database: DatabaseService, query: SQL) =>
  executeRawOn(database.dialect.kind, database.client, query)

/**
 * Copy every expired key not yet traced into its trace, the expiry as the time
 * it stopped. Runs before anything that may delete expired keys, so no key
 * leaves without one.
 */
export const traceExpiredKeys = async (
  database: DatabaseService,
  now: Readonly<Date> = new Date()
): Promise<void> => {
  const { dialect } = database
  await run(
    database,
    sql`INSERT INTO ${tombstones(dialect)}
          (id, reference_id, name, start, key_hash, reason, revoked_at, refused_count)
        SELECT id, reference_id, name, start, key, 'expired', expires_at, 0
        FROM ${apiKeys(dialect)}
        WHERE expires_at IS NOT NULL AND expires_at < ${instant(dialect, now)}
        ON CONFLICT (id) DO NOTHING`
  )
}

/** Trace as revoked now the keys of `ownerId` the condition names, before their rows are deleted. */
const traceRevoked = async (
  database: DatabaseService,
  ownerId: string,
  which: SQL,
  now: Readonly<Date>
): Promise<void> => {
  const { dialect } = database
  await run(
    database,
    sql`INSERT INTO ${tombstones(dialect)}
          (id, reference_id, name, start, key_hash, reason, revoked_at, refused_count)
        SELECT id, reference_id, name, start, key, 'revoked', ${instant(dialect, now)}, 0
        FROM ${apiKeys(dialect)}
        WHERE reference_id = ${ownerId}${which}
        ON CONFLICT (id) DO NOTHING`
  )
}

/** Trace the key `id` of `ownerId` as revoked now, before its row is deleted. */
export const traceRevokedKey = (
  database: DatabaseService,
  key: { readonly id: string; readonly ownerId: string },
  now: Readonly<Date> = new Date()
): Promise<void> => traceRevoked(database, key.ownerId, sql` AND id = ${key.id}`, now)

/**
 * Trace every key of `ownerId` as revoked now: a password reset and turning
 * two-step verification on revoke them all at once.
 */
export const traceAccountKeysRevoked = (
  database: DatabaseService,
  ownerId: string,
  now: Readonly<Date> = new Date()
): Promise<void> => traceRevoked(database, ownerId, sql``, now)

/**
 * Drop the trace of a key that is still there: a revocation that did not go
 * through leaves no trace of a key that still works.
 */
export const untraceLiveKey = async (database: DatabaseService, keyId: string): Promise<void> => {
  const { dialect } = database
  await run(
    database,
    sql`DELETE FROM ${tombstones(dialect)} WHERE id = ${keyId}
        AND EXISTS (SELECT 1 FROM ${apiKeys(dialect)} WHERE id = ${keyId})`
  )
}

/** Delete every trace older than the retention window. */
export const sweepTombstones = async (
  database: DatabaseService,
  now: Readonly<Date> = new Date()
): Promise<void> => {
  const { dialect } = database
  await run(
    database,
    sql`DELETE FROM ${tombstones(dialect)} WHERE revoked_at < ${instant(dialect, cutoffOf(now))}`
  )
}

/**
 * Count one refused request presenting the key whose hash is `keyHash`. A key
 * with no trace (it never existed, or its window is over) records nothing.
 */
export const countRefusedPresentation = async (
  database: DatabaseService,
  keyHash: string,
  now: Readonly<Date> = new Date()
): Promise<void> => {
  const { dialect } = database
  await sweepTombstones(database, now)
  await run(
    database,
    sql`UPDATE ${tombstones(dialect)}
        SET refused_count = refused_count + 1, last_refused_at = ${instant(dialect, now)}
        WHERE key_hash = ${keyHash}`
  )
}

const isoOf = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value as string | number)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** A stored trace as `revokedApiKeys` answers it: never the hash. */
const toRevokedApiKey = (row: Readonly<Record<string, unknown>>): RevokedApiKey => ({
  id: String(row['id']),
  name: stringOrNull(row['name']),
  start: stringOrNull(row['start']),
  reason: row['reason'] === 'expired' ? 'expired' : 'revoked',
  revokedAt: isoOf(row['revoked_at']) ?? new Date(0).toISOString(),
  refusedCount: Number(row['refused_count'] ?? 0),
  lastRefusedAt: isoOf(row['last_refused_at']),
})

/** The traces of `ownerId`'s dead keys still in their window, the most recent first. */
export const listTombstones = async (
  database: DatabaseService,
  ownerId: string,
  now: Readonly<Date> = new Date()
): Promise<ReadonlyArray<RevokedApiKey>> => {
  const { dialect } = database
  await sweepTombstones(database, now)
  const rows = await run(
    database,
    sql`SELECT id, name, start, reason, revoked_at, refused_count, last_refused_at
        FROM ${tombstones(dialect)}
        WHERE reference_id = ${ownerId}
        ORDER BY revoked_at DESC, id`
  )
  return rows.map(toRevokedApiKey)
}
