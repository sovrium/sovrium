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
import { AutomationUnkeptRunRepository } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { AutomationUnkeptRunRepositoryLive } from './automation-unkept-run-repository-live'
import type { UnkeptRun } from '@/application/ports/repositories/automations/automation-unkept-run-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** A migrated in-memory database. */
const migratedDatabase = (): PortableDb => {
  const client = new SqliteDatabase(':memory:')
  migrate(drizzle({ client }), {
    migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite'),
  })
  return makeSerializedSqliteClient(client, { logQuery: () => undefined }) as unknown as PortableDb
}

const run = <A>(
  db: PortableDb,
  program: Effect.Effect<A, unknown, AutomationUnkeptRunRepository>
) =>
  Effect.runPromise(
    program.pipe(
      Effect.provide(AutomationUnkeptRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

const count = (entry: UnkeptRun) =>
  Effect.flatMap(Effect.service(AutomationUnkeptRunRepository), (repo) => repo.count(entry))

const listSince = (hour: string) =>
  Effect.flatMap(Effect.service(AutomationUnkeptRunRepository), (repo) => repo.listSince(hour))

describe('AutomationUnkeptRunRepository', () => {
  test('runs of one hour add up in one row, the slowest kept', async () => {
    const db = migratedDatabase()
    const hour = '2026-11-25T09'
    await Promise.all(
      [12, 40, 7].map((durationMs, index) =>
        run(
          db,
          count({ automationName: 'open-invoices', hour, durationMs, clientError: index === 2 })
        )
      )
    )
    expect(await run(db, listSince(hour))).toEqual([
      {
        automationName: 'open-invoices',
        hour,
        runs: 3,
        clientErrors: 1,
        totalMs: 59,
        slowestMs: 40,
      },
    ])
  })

  test('lists the hours from the one asked for on, oldest first', async () => {
    const db = migratedDatabase()
    for (const hour of ['2026-11-25T07', '2026-11-25T09', '2026-11-25T08']) {
      await run(db, count({ automationName: 'a', hour, durationMs: 5, clientError: false }))
    }
    const hours = await run(db, listSince('2026-11-25T08'))
    expect(hours.map((entry) => entry.hour)).toEqual(['2026-11-25T08', '2026-11-25T09'])
  })
})
