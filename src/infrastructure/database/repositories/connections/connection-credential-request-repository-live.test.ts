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
import { Effect } from 'effect'
import { ConnectionCredentialRequestRepository } from '@/application/ports/repositories/connections/connection-credential-request-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { ConnectionCredentialRequestRepositoryLive } from './connection-credential-request-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const NOW = new Date('2026-11-11T10:00:00.000Z')
const HOUR = 3_600_000

/** An in-memory SQLite database migrated by the shipped migrations, with two connections. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  for (const [id, name] of [
    ['c-drive', 'client-drive'],
    ['c-calendar', 'staff-calendar'],
  ] as const) {
    client.run(
      `INSERT INTO system_connections (id, name, provider, type, credentials, created_at, updated_at) VALUES (?, ?, 'google', 'oauth2', '{}', ?, ?)`,
      [id, name, NOW.getTime(), NOW.getTime()]
    )
  }
  return { client, db: orm as unknown as PortableDb }
}

const withRequests = <A>(
  db: PortableDb,
  call: (
    repo: typeof ConnectionCredentialRequestRepository.Service
  ) => Effect.Effect<A, unknown, never>
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* call(yield* ConnectionCredentialRequestRepository)
    }).pipe(
      Effect.provide(ConnectionCredentialRequestRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const replace = (db: PortableDb, secretHash: string, expiresAt: Date) =>
  withRequests(db, (repo) =>
    repo.replaceUnused({
      connectionId: 'c-drive',
      secretHash,
      createdBy: 'nobody',
      expiresAt,
      now: NOW,
    })
  )

const create = async (db: PortableDb, secretHash: string, expiresAt: Date): Promise<string> =>
  (await replace(db, secretHash, expiresAt)).id

const findLive = (db: PortableDb, secretHash: string, connectionId = 'c-drive', now = NOW) =>
  withRequests(db, (repo) => repo.findLiveByHash({ connectionId, secretHash, now }))

const claim = (db: PortableDb, id: string, now = NOW) =>
  withRequests(db, (repo) => repo.claim({ id, now }))

describe('ConnectionCredentialRequestRepositoryLive', () => {
  test('a link is read without being used, for its own connection, and used once', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const id = await create(db, 'hash-a', new Date(NOW.getTime() + HOUR))
    expect(await findLive(db, 'hash-a', 'c-calendar')).toBeUndefined()
    expect(await findLive(db, 'hash-a')).toEqual({ id, createdBy: 'nobody' })
    expect(await findLive(db, 'hash-a')).toEqual({ id, createdBy: 'nobody' })
    expect(await claim(db, id)).toBe(true)
    expect(await claim(db, id)).toBe(false)
    expect(await findLive(db, 'hash-a')).toBeUndefined()
    expect(await withRequests(db, (repo) => repo.findLiveById({ id, now: NOW }))).toBeUndefined()
    expect(await findLive(db, 'hash-unknown')).toBeUndefined()
  })

  test('an expired link is neither read nor used', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const id = await create(db, 'hash-b', new Date(NOW.getTime() - 1))
    expect(await findLive(db, 'hash-b')).toBeUndefined()
    expect(await claim(db, id)).toBe(false)
  })

  test('a new link revokes the unused links of its connection and keeps a used one', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const used = await create(db, 'hash-used', new Date(NOW.getTime() + HOUR))
    expect(await claim(db, used)).toBe(true)
    const unused = await create(db, 'hash-unused', new Date(NOW.getTime() + HOUR))
    const replaced = await replace(db, 'hash-new', new Date(NOW.getTime() + HOUR))
    expect(replaced.revoked).toEqual([unused])
    const left = client
      .query('SELECT secret_hash FROM system_connection_credential_requests ORDER BY secret_hash')
      .all()
    expect(left).toEqual([{ secret_hash: 'hash-new' }, { secret_hash: 'hash-used' }])
  })

  test('two asks one after the other leave one live link', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const first = await replace(db, 'hash-one', new Date(NOW.getTime() + HOUR))
    const second = await replace(db, 'hash-two', new Date(NOW.getTime() + HOUR))
    expect(first.revoked).toEqual([])
    expect(second.revoked).toEqual([first.id])
    const live = client.query('SELECT id FROM system_connection_credential_requests').all()
    expect(live).toHaveLength(1)
  })

  test('a released claim leaves the link usable again, and only the claim that made it releases it', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const id = await create(db, 'hash-c', new Date(NOW.getTime() + HOUR))
    expect(await claim(db, id)).toBe(true)
    await withRequests(db, (repo) => repo.release({ id, usedAt: new Date(NOW.getTime() - 1) }))
    expect(await findLive(db, 'hash-c')).toBeUndefined()
    await withRequests(db, (repo) => repo.release({ id, usedAt: NOW }))
    expect(await findLive(db, 'hash-c')).toEqual({ id, createdBy: 'nobody' })
  })

  test('the sweep deletes expired requests, at most its limit, saying which were used', async () => {
    const { client, db } = migratedDatabase()
    client.run('PRAGMA foreign_keys = OFF')
    const usedId = await create(db, 'hash-old-1', new Date(NOW.getTime() + HOUR))
    expect(await claim(db, usedId)).toBe(true)
    client.run('UPDATE system_connection_credential_requests SET expires_at = ? WHERE id = ?', [
      NOW.getTime() - 2 * HOUR,
      usedId,
    ])
    await create(db, 'hash-old-2', new Date(NOW.getTime() - HOUR))
    await create(db, 'hash-live', new Date(NOW.getTime() + HOUR))
    const first = await withRequests(db, (repo) => repo.deleteExpired({ now: NOW, limit: 1 }))
    expect(first.map((row) => [row.connection, row.used])).toEqual([['client-drive', true]])
    const second = await withRequests(db, (repo) => repo.deleteExpired({ now: NOW, limit: 10 }))
    expect(second.map((row) => row.used)).toEqual([false])
    const left = client.query('SELECT secret_hash FROM system_connection_credential_requests').all()
    expect(left).toEqual([{ secret_hash: 'hash-live' }])
  })
})
