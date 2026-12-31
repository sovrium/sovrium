/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's day on SQLite: a reservation is added by one conditional
 * statement, so concurrent calls never take the day past its budget, and a
 * settlement adds the difference without a condition.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AiAgentDailyUsageRepository } from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { AiAgentDailyUsageRepositoryLive } from './ai-agent-daily-usage-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const DAY = '2026-11-12'

/** An in-memory SQLite database migrated by the shipped migrations. */
const migratedDatabase = (): PortableDb => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../../../drizzle/sqlite') })
  return orm as unknown as PortableDb
}

/** Run `use` against the live repository over `db`. */
const withRepository = <A, E>(
  db: PortableDb,
  use: (repo: typeof AiAgentDailyUsageRepository.Service) => Effect.Effect<A, E>
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(AiAgentDailyUsageRepository, use).pipe(
      Effect.provide(AiAgentDailyUsageRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: dialectOf('sqlite') })
    )
  )

describe('the reservation of an agent day on SQLite', () => {
  test('admits exactly 12 of 20 concurrent reservations of 1,000 against 12,000', async () => {
    const db = migratedDatabase()
    const admitted = await withRepository(db, (repo) =>
      Effect.all(
        Array.from({ length: 20 }, () =>
          repo.reserve({ agent: 'kit-rush', day: DAY, tokens: 1000, max: 12_000 })
        ),
        { concurrency: 'unbounded' }
      )
    )
    expect(admitted.filter(Boolean)).toHaveLength(12)
    expect(await withRepository(db, (repo) => repo.spent({ agent: 'kit-rush', day: DAY }))).toBe(
      12_000
    )
  })

  test('refuses an estimate larger than the whole budget, the first of the day included', async () => {
    const db = migratedDatabase()
    const admitted = await withRepository(db, (repo) =>
      repo.reserve({ agent: 'kit-tiny', day: DAY, tokens: 1003, max: 100 })
    )
    expect(admitted).toBe(false)
    expect(await withRepository(db, (repo) => repo.spent({ agent: 'kit-tiny', day: DAY }))).toBe(0)
  })

  test('a settlement adds the difference, negative or positive, without a condition', async () => {
    const db = migratedDatabase()
    const spent = await withRepository(db, (repo) =>
      Effect.gen(function* () {
        yield* repo.reserve({ agent: 'kit-desk', day: DAY, tokens: 1000, max: 1000 })
        yield* repo.add({ agent: 'kit-desk', day: DAY, tokens: -400 })
        yield* repo.add({ agent: 'kit-desk', day: DAY, tokens: 700 })
        return yield* repo.spent({ agent: 'kit-desk', day: DAY })
      })
    )
    expect(spent).toBe(1300)
  })
})
