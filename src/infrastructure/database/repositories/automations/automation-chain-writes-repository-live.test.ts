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
import { AutomationChainWritesRepository } from '@/application/ports/repositories/automations/automation-chain-writes-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { AutomationChainWritesRepositoryLive } from './automation-chain-writes-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory database holding one root run, `root-1`. */
const databaseWithRoot = () => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  client.run(
    "INSERT INTO system_automation_runs (id, automation_id, status, created_at) VALUES ('root-1', 'a1', 'running', 0)"
  )
  const db = makeSerializedSqliteClient(client, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { client, db }
}

const run = <A>(
  db: PortableDb,
  program: Effect.Effect<A, unknown, AutomationChainWritesRepository>
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(AutomationChainWritesRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const append = (keys: readonly string[], bound = 1000) =>
  Effect.flatMap(Effect.service(AutomationChainWritesRepository), (repo) =>
    repo.append({ rootRunId: 'root-1', keys, bound })
  )

const read = Effect.flatMap(Effect.service(AutomationChainWritesRepository), (repo) =>
  repo.read('root-1')
)

describe('AutomationChainWritesRepository', () => {
  test('runs of one chain appending at once lose no record', async () => {
    const { db } = databaseWithRoot()
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => run(db, append([`contracts\u0000${String(i)}`])))
    )
    const keys = await run(db, read)
    expect(keys.toSorted()).toEqual(
      Array.from({ length: 40 }, (_, i) => `contracts\u0000${String(i)}`).toSorted()
    )
  })

  test('a record written twice is kept once', async () => {
    const { db } = databaseWithRoot()
    await run(db, append(['people\u00003']))
    await run(db, append(['people\u00003', 'people\u00004']))
    expect(await run(db, read)).toEqual(['people\u00003', 'people\u00004'])
  })

  test('past the bound nothing more is appended', async () => {
    const { db } = databaseWithRoot()
    await run(db, append(['t\u00001', 't\u00002', 't\u00003'], 2))
    await run(db, append(['t\u00004'], 2))
    expect(await run(db, read)).toEqual(['t\u00001', 't\u00002', 't\u00003'])
  })

  test('a root that wrote nothing, or is gone, holds an empty set', async () => {
    const { db } = databaseWithRoot()
    expect(await run(db, read)).toEqual([])
    await run(db, append([]))
    expect(await run(db, read)).toEqual([])
  })
})
