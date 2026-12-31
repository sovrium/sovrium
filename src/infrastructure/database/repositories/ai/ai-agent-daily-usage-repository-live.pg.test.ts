/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's day on PostgreSQL: twenty reservations sent at once over a pool
 * of connections are decided by the database alone, so exactly as many fit as
 * the budget holds.
 *
 * Pinned against a real PostgreSQL testcontainer migrated by the real
 * migrations.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { AiAgentDailyUsageRepository } from '@/application/ports/repositories/ai/ai-agent-daily-usage-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { AiAgentDailyUsageRepositoryLive } from './ai-agent-daily-usage-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'ai-agent-daily-usage-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const DAY = '2026-11-12'

describe.skipIf(!dockerReachable)('the reservation of an agent day on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL({ url, max: 20 })
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  const withRepository = <A, E>(
    use: (repo: typeof AiAgentDailyUsageRepository.Service) => Effect.Effect<A, E>
  ): Promise<A> =>
    Effect.runPromise(
      Effect.flatMap(AiAgentDailyUsageRepository, use).pipe(
        Effect.provide(AiAgentDailyUsageRepositoryLive),
        Effect.provideService(Database, {
          client: drizzle({ client }) as unknown as PortableDb,
          dialect: dialectOf('postgres'),
        })
      )
    )

  test('admits exactly 12 of 20 concurrent reservations of 1,000 against 12,000', async () => {
    const admitted = await withRepository((repo) =>
      Effect.all(
        Array.from({ length: 20 }, () =>
          repo.reserve({ agent: 'kit-rush', day: DAY, tokens: 1000, max: 12_000 })
        ),
        { concurrency: 'unbounded' }
      )
    )
    expect(admitted.filter(Boolean)).toHaveLength(12)
    expect(await withRepository((repo) => repo.spent({ agent: 'kit-rush', day: DAY }))).toBe(12_000)
  })

  test('a settlement gives back the unused part of a reservation', async () => {
    const spent = await withRepository((repo) =>
      Effect.gen(function* () {
        yield* repo.reserve({ agent: 'kit-desk', day: DAY, tokens: 1000, max: 1000 })
        yield* repo.add({ agent: 'kit-desk', day: DAY, tokens: -400 })
        return yield* repo.spent({ agent: 'kit-desk', day: DAY })
      })
    )
    expect(spent).toBe(600)
  })
})
