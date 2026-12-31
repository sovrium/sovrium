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
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  countRefusedPresentation,
  listTombstones,
  sweepTombstones,
  traceAccountKeysRevoked,
  traceExpiredKeys,
  traceRevokedKey,
  untraceLiveKey,
} from './api-key-tombstones'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-11-29T09:00:00.000Z')

/** A migrated in-memory SQLite holding two accounts, as the traces are written on it. */
const sqlite = () => {
  const client = new SqliteDatabase(':memory:')
  client.run('PRAGMA foreign_keys = ON')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../drizzle/sqlite') })
  const database = { client: orm, dialect: dialectOf('sqlite') } as unknown as DatabaseService
  const at = NOW.getTime()
  for (const id of ['dana', 'marek']) {
    client.run(
      'INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
      [id, id, `${id}@example.com`, at, at]
    )
  }
  const addKey = (id: string, owner: string, expiresAt: number | null = null) =>
    client.run(
      'INSERT INTO auth_api_key (id, name, start, key, reference_id, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, `Key ${id}`, 'abcdef', `hash-${id}`, owner, expiresAt, at, at]
    )
  const dropKey = (id: string) => client.run('DELETE FROM auth_api_key WHERE id = ?', [id])
  const traces = (): number =>
    (client.query('SELECT count(*) AS n FROM auth_api_key_tombstone').get() as { n: number }).n
  return { client, database, addKey, dropKey, traces }
}

describe('api key tombstones', () => {
  test('a revoked key is traced for its owner only, never with its hash', async () => {
    const db = sqlite()
    db.addKey('k1', 'dana')
    await traceRevokedKey(db.database, { id: 'k1', ownerId: 'marek' }, NOW)
    expect(db.traces()).toBe(0)
    await traceRevokedKey(db.database, { id: 'k1', ownerId: 'dana' }, NOW)
    db.dropKey('k1')
    const listed = await listTombstones(db.database, 'dana', NOW)
    expect(listed).toEqual([
      {
        id: 'k1',
        name: 'Key k1',
        start: 'abcdef',
        reason: 'revoked',
        revokedAt: NOW.toISOString(),
        refusedCount: 0,
        lastRefusedAt: null,
      },
    ])
    expect(JSON.stringify(listed)).not.toContain('hash-k1')
    expect(await listTombstones(db.database, 'marek', NOW)).toEqual([])
  })

  test('an expired key is traced once, dated by its expiry, a live key not at all', async () => {
    const db = sqlite()
    const expiredAt = NOW.getTime() - 60_000
    db.addKey('old', 'dana', expiredAt)
    db.addKey('live', 'dana', NOW.getTime() + DAY)
    await traceExpiredKeys(db.database, NOW)
    await traceExpiredKeys(db.database, NOW)
    const listed = await listTombstones(db.database, 'dana', NOW)
    expect(listed.map((trace) => [trace.id, trace.reason, trace.revokedAt])).toEqual([
      ['old', 'expired', new Date(expiredAt).toISOString()],
    ])
  })

  test('each refused presentation is counted exactly; an unknown key records nothing', async () => {
    const db = sqlite()
    db.addKey('k2', 'dana')
    await traceRevokedKey(db.database, { id: 'k2', ownerId: 'dana' }, NOW)
    db.dropKey('k2')
    const later = new Date(NOW.getTime() + 60_000)
    await countRefusedPresentation(db.database, 'hash-k2', NOW)
    await countRefusedPresentation(db.database, 'hash-k2', later)
    await countRefusedPresentation(db.database, 'hash-unknown', later)
    const [trace] = await listTombstones(db.database, 'dana', later)
    expect(trace?.refusedCount).toBe(2)
    expect(trace?.lastRefusedAt).toBe(later.toISOString())
    expect(db.traces()).toBe(1)
  })

  test('a trace older than 30 days is swept, a younger one kept', async () => {
    const db = sqlite()
    db.addKey('a', 'dana')
    db.addKey('b', 'dana')
    await traceRevokedKey(
      db.database,
      { id: 'a', ownerId: 'dana' },
      new Date(NOW.getTime() - 31 * DAY)
    )
    await traceRevokedKey(
      db.database,
      { id: 'b', ownerId: 'dana' },
      new Date(NOW.getTime() - 29 * DAY)
    )
    await sweepTombstones(db.database, NOW)
    expect((await listTombstones(db.database, 'dana', NOW)).map((trace) => trace.id)).toEqual(['b'])
  })

  test('a revocation that did not go through leaves no trace of a live key', async () => {
    const db = sqlite()
    db.addKey('k3', 'dana')
    await traceRevokedKey(db.database, { id: 'k3', ownerId: 'dana' }, NOW)
    await untraceLiveKey(db.database, 'k3')
    expect(db.traces()).toBe(0)
  })

  test('revoking every key of an account traces each, and the account takes its traces with it', async () => {
    const db = sqlite()
    db.addKey('d1', 'dana')
    db.addKey('d2', 'dana')
    db.addKey('m1', 'marek')
    await traceAccountKeysRevoked(db.database, 'dana', NOW)
    await traceRevokedKey(db.database, { id: 'm1', ownerId: 'marek' }, NOW)
    expect(db.traces()).toBe(3)
    db.client.run("DELETE FROM auth_user WHERE id = 'dana'")
    expect(db.traces()).toBe(1)
  })
})
