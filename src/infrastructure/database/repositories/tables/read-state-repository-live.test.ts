/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect, Layer } from 'effect'
import { ReadStateRepository } from '@/application/ports/repositories/tables/read-state-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { ReadStateRepositoryLive } from './read-state-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const TARGET = { userId: 'theo', tableName: 'channels', recordId: '1' }

/** A store whose database clock reads the given instants, one per statement dated by it. */
const storeAt = (...instants: readonly string[]) => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run(
    `CREATE TABLE system_read_state (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, table_name TEXT NOT NULL,
     record_id TEXT NOT NULL, last_read_at INTEGER NOT NULL, UNIQUE (user_id, table_name, record_id))`
  )
  const clock = instants.values()
  const sqliteDialect = dialectOf('sqlite')
  const dialect = {
    ...sqliteDialect,
    sql: {
      ...sqliteDialect.sql,
      nowTimestamp: () => sql`${Date.parse(clock.next().value ?? '')}`,
    },
  }
  const client = drizzle({ client: sqlite }) as unknown as PortableDb
  return ReadStateRepositoryLive.pipe(Layer.provide(Layer.succeed(Database, { client, dialect })))
}

describe('ReadStateRepositoryLive.markRead', () => {
  test('dates the mark, first or moved, by the database clock and never by this process', async () => {
    const program = Effect.gen(function* () {
      const store = yield* ReadStateRepository
      yield* store.markRead(TARGET)
      const first = yield* store.listForUser(TARGET.userId)
      yield* store.markRead(TARGET)
      const moved = yield* store.listForUser(TARGET.userId)
      return { first, moved }
    })
    const { first, moved } = await Effect.runPromise(
      program.pipe(Effect.provide(storeAt('2031-03-04T09:00:00.000Z', '2031-03-04T09:05:00.000Z')))
    )
    expect(first.map((p) => p.lastReadAt.toISOString())).toEqual(['2031-03-04T09:00:00.000Z'])
    expect(moved.map((p) => p.lastReadAt.toISOString())).toEqual(['2031-03-04T09:05:00.000Z'])
  })
})
