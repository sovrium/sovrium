/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { readLiveSessionIdsIn } from './session-liveness-queries'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const HOUR = 60 * 60 * 1000

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES ('emma', 'Emma', 'emma@example.com', 1, ?, ?)`,
    [Date.now(), Date.now()]
  )
  return { client, db: orm as unknown as PortableDb }
}

/** A sign-in session of Emma's, opened `ageMs` ago and expiring in a day. */
const insertSession = (client: SqliteDatabase, id: string, ageMs = 0): void => {
  const opened = Date.now() - ageMs
  client.run(
    `INSERT INTO auth_session (id, user_id, token, expires_at, created_at, updated_at) VALUES (?, 'emma', ?, ?, ?, ?)`,
    [id, `token-${id}`, Date.now() + 24 * HOUR, opened, opened]
  )
}

/** An API key of Emma's: enabled unless said otherwise, expiring at `expiresAt` (never by default). */
const insertKey = (
  client: SqliteDatabase,
  id: string,
  options: { readonly enabled?: boolean; readonly expiresAt?: number } = {}
): void => {
  client.run(
    `INSERT INTO auth_api_key (id, key, reference_id, enabled, expires_at, created_at, updated_at) VALUES (?, ?, 'emma', ?, ?, ?, ?)`,
    [
      id,
      `hashed-${id}`,
      options.enabled === false ? 0 : 1,
      options.expiresAt ?? null,
      Date.now(),
      Date.now(),
    ]
  )
}

/**
 * A connection opened with an `x-api-key` carries the key's id as its session
 * id. The re-check sweep asks this reader which of its connections' sessions
 * are alive and closes the others with the session-ended code, so a key that
 * is not answered here would see its record subscription closed within one
 * sweep while the key is still valid.
 */
describe('readLiveSessionIdsIn: a connection opened with an API key', () => {
  test('lives while its key is accepted', async () => {
    const { client, db } = migratedDatabase()
    insertSession(client, 'session-1')
    insertKey(client, 'key-1')
    const live = await readLiveSessionIdsIn(db)(['session-1', 'key-1'])
    expect([...live].sort()).toEqual(['key-1', 'session-1'])
  })

  test('ends once its key is revoked', async () => {
    const { client, db } = migratedDatabase()
    insertKey(client, 'key-1')
    client.run(`DELETE FROM auth_api_key WHERE id = 'key-1'`)
    expect([...(await readLiveSessionIdsIn(db)(['key-1']))]).toEqual([])
  })

  test('ends once its key has expired', async () => {
    const { client, db } = migratedDatabase()
    insertKey(client, 'key-1', { expiresAt: Date.now() - 1000 })
    insertKey(client, 'key-2', { expiresAt: Date.now() + HOUR })
    expect([...(await readLiveSessionIdsIn(db)(['key-1', 'key-2']))]).toEqual(['key-2'])
  })

  test('ends once its key is disabled', async () => {
    const { client, db } = migratedDatabase()
    insertKey(client, 'key-1', { enabled: false })
    expect([...(await readLiveSessionIdsIn(db)(['key-1']))]).toEqual([])
  })

  test('an id that names neither a session nor a key is not alive', async () => {
    const { db } = migratedDatabase()
    expect([...(await readLiveSessionIdsIn(db)(['gone']))]).toEqual([])
  })

  test('under session limits, a key stays alive while a timed-out session ends', async () => {
    const { client, db } = migratedDatabase()
    insertSession(client, 'session-old', 2 * HOUR)
    insertKey(client, 'key-1')
    const limits = { idleMs: HOUR, single: false }
    const live = await readLiveSessionIdsIn(db, limits)(['session-old', 'key-1'])
    expect([...live]).toEqual(['key-1'])
  })
})
