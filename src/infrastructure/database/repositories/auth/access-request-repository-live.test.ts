/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import { AccessRequestRepository } from '@/application/ports/repositories/auth/access-request-repository'
import { sweepExpiredAccessRequests } from '@/application/use-cases/auth/access-request-settle'
import { ACCESS_REQUEST_DECIDING_LEASE_MS } from '@/domain/models/app/auth/access-requests-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AccessRequestRepositoryLive } from './access-request-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const MINUTE = 60 * 1000
const T0 = new Date('2026-11-11T09:00:00.000Z')

afterEach(() => {
  setSystemTime()
})

/** An in-memory SQLite database migrated by the shipped migrations, with one requester. */
const migratedDatabase = () => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  client.run(
    `INSERT INTO auth_user (id, name, email, email_verified, created_at, updated_at) VALUES ('lea', 'Léa', 'lea@example.com', 1, ?, ?)`,
    [T0.getTime(), T0.getTime()]
  )
  return { client, db: orm as unknown as PortableDb }
}

/** A pending `role` request of Léa's, opened at `T0`. */
const insertPending = (client: SqliteDatabase, id: string): void => {
  client.run(
    `INSERT INTO auth_access_request (id, requester_id, kind, role, created_at, state) VALUES (?, 'lea', 'role', 'member', ?, 'pending')`,
    [id, T0.getTime()]
  )
}

const stateOf = (client: SqliteDatabase, id: string): unknown =>
  client
    .query<{ state: unknown }, [string]>('SELECT state FROM auth_access_request WHERE id = ?')
    .get(id)?.state

/**
 * Run `program` on the live repository over `db`. The sweep records only
 * expiries, which these requests never reach, so the audit trail is not read.
 */
const run = <A>(db: PortableDb, program: Effect.Effect<A, unknown, AccessRequestRepository>) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(AccessRequestRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const claim = (id: string) =>
  Effect.flatMap(AccessRequestRepository, (repo) => repo.transition(id, 'pending', 'deciding'))

const sweep = sweepExpiredAccessRequests.pipe(
  Effect.provideService(AuditLogRepository, {} as AuditLogRepository['Service'])
)

describe('a request left deciding returns to pending', () => {
  test('after ten minutes, at the next sweep; not before', async () => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-1')
    setSystemTime(T0)
    expect(await run(db, claim('req-1'))).toBe(true)

    setSystemTime(new Date(T0.getTime() + ACCESS_REQUEST_DECIDING_LEASE_MS - MINUTE))
    await run(db, sweep)
    expect(stateOf(client, 'req-1')).toBe('deciding')

    setSystemTime(new Date(T0.getTime() + ACCESS_REQUEST_DECIDING_LEASE_MS + MINUTE))
    await run(db, sweep)
    expect(stateOf(client, 'req-1')).toBe('pending')
    // Pending again, it can be claimed by the next decision.
    expect(await run(db, claim('req-1'))).toBe(true)
  })

  test('the lease is ten minutes', () => {
    expect(ACCESS_REQUEST_DECIDING_LEASE_MS).toBe(10 * MINUTE)
  })

  test('a decision that concluded is left alone, and a fresh one keeps its claim', async () => {
    const { client, db } = migratedDatabase()
    insertPending(client, 'req-old')
    insertPending(client, 'req-new')
    setSystemTime(T0)
    await run(db, claim('req-old'))
    await run(
      db,
      Effect.flatMap(AccessRequestRepository, (repo) =>
        repo.transition('req-old', 'deciding', 'approved')
      )
    )
    setSystemTime(new Date(T0.getTime() + 15 * MINUTE))
    await run(db, claim('req-new'))
    const released = await run(
      db,
      Effect.flatMap(AccessRequestRepository, (repo) =>
        repo.releaseStaleDecisions(new Date(Date.now() - ACCESS_REQUEST_DECIDING_LEASE_MS), 100)
      )
    )
    expect(released).toBe(0)
    expect(stateOf(client, 'req-old')).toBe('approved')
    expect(stateOf(client, 'req-new')).toBe('deciding')
  })
})
