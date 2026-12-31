/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A cron tick claimed on PostgreSQL: of every server claiming one tick of one
 * entry, exactly one is granted it, and a claim keeps an hour of its entry's
 * ticks. Pinned against a real PostgreSQL testcontainer migrated by the real
 * migrations, with `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import {
  CronTickClaimRepository,
  type CronTick,
} from '@/application/ports/repositories/automations/cron-tick-claim-repository'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { CronTickClaimRepositoryLive } from './cron-tick-claim-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'cron-tick-claim-repository-live.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const tick = (entry: string, at: string): CronTick => ({
  automationName: 'appointment-reminder-digest',
  entry,
  tickAt: new Date(at),
})

describe.skipIf(!dockerReachable)('a cron tick claimed on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    client = new SQL({ url, max: 10 })
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  const claimAll = (ticks: readonly CronTick[]) =>
    Effect.runPromise(
      Effect.flatMap(CronTickClaimRepository, (claims) =>
        Effect.forEach(ticks, (tick) => claims.claim(tick), { concurrency: 'unbounded' })
      ).pipe(
        Effect.provide(CronTickClaimRepositoryLive),
        Effect.provideService(Database, {
          client: drizzle({ client }) as unknown as PortableDb,
          dialect: dialectOf('postgres'),
        })
      )
    )

  const kept = async (entry: string): Promise<readonly string[]> =>
    (
      (await client.unsafe(
        `SELECT tick_at FROM system.automation_cron_ticks WHERE entry = $1 ORDER BY tick_at`,
        [entry]
      )) as { tick_at: Date }[]
    ).map((row) => new Date(row.tick_at).toISOString())

  test('of eight servers claiming one tick at once, exactly one runs it', async () => {
    const granted = await claimAll(
      Array.from({ length: 8 }, () => tick('every-two-seconds', '2026-12-08T09:00:02Z'))
    )
    expect(granted.filter(Boolean)).toHaveLength(1)
  })

  test('the next tick, and another entry on the same tick, are claimed apart', async () => {
    const granted = await claimAll([
      tick('every-two-seconds', '2026-12-08T09:00:04Z'),
      tick('nightly', '2026-12-08T09:00:02Z'),
    ])
    expect(granted).toEqual([true, true])
  })

  test('a claim drops its entry ticks older than an hour and keeps the rest', async () => {
    await claimAll([tick('hourly', '2026-12-08T07:00:00Z'), tick('hourly', '2026-12-08T08:30:00Z')])
    await claimAll([tick('hourly', '2026-12-08T09:00:00Z')])
    expect(await kept('hourly')).toEqual(['2026-12-08T08:30:00.000Z', '2026-12-08T09:00:00.000Z'])
  })
})
