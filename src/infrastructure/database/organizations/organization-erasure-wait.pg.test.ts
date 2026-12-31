/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wait of an erasure for the runs being written, on a real PostgreSQL
 * testcontainer, with `RUN_PG_MIGRATION_TESTS=1`: it ends when they have, a run's
 * write is never the one that gives up, and it fails when it is never given.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { LONGEST_WAIT_MS, runsBeingWrittenEnded } from './organization-erasure-wait'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'organization-erasure-wait.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const databaseOver = (client: SQL): DatabaseService => ({
  client: drizzle({ client }) as unknown as PortableDb,
  dialect: dialectOf('postgres'),
})

/** The end of a run, as its server writes it. */
const endRun = (on: SQL, id: string) =>
  on.unsafe(`UPDATE system.automation_runs SET status = 'completed' WHERE id = '${id}'`)

describe.skipIf(!dockerReachable)('the wait for the runs being written, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const databaseUrl = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl }))
    client = new SQL(databaseUrl)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('nightly', 'nightly', '{}'::jsonb, '[]'::jsonb)`
    )
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status) VALUES ('under-way', 'nightly', 'running'), ('other', 'nightly', 'running')`
    )
  }, 180_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  /** A run being written, its transaction left open until `commit`. */
  const beingWritten = async () => {
    const written = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const ended = client.begin(async (tx) => {
      await endRun(tx, 'under-way')
      written.resolve()
      await release.promise
    })
    await written.promise
    return {
      commit: async () => {
        release.resolve()
        await ended
      },
    }
  }

  test('it settles once the run being written is saved, and not before', async () => {
    const run = await beingWritten()
    let isSettled = false
    const waited = runsBeingWrittenEnded(databaseOver(client)).then(() => {
      isSettled = true
    })
    // Longer than one request waits: it lets the writes through, and asks again.
    await Bun.sleep(LONGEST_WAIT_MS + 200)
    expect(isSettled).toBe(false)
    await run.commit()
    await waited
    expect(isSettled).toBe(true)
  }, 30_000)

  test.each(['statement_timeout', 'lock_timeout'])(
    'a run’s write waits behind it and is never refused, under a %s of the server',
    async (setting) => {
      const pool = new SQL({
        url: container.getConnectionUri(),
        max: 4,
        connection: { [setting]: '600' },
      } as unknown as ConstructorParameters<typeof SQL>[0])
      const run = await beingWritten()
      const waited = runsBeingWrittenEnded(databaseOver(pool))
      const refused: unknown[] = []
      for (const _ of Array.from({ length: 20 }))
        await endRun(pool, 'other').catch((error: unknown) => refused.push(error))
      await run.commit()
      await waited
      expect(refused).toEqual([])
      await pool.close()
    },
    30_000
  )

  test('it fails, and says why, when the table is never given', async () => {
    const run = await beingWritten()
    try {
      const failure = await runsBeingWrittenEnded(databaseOver(client)).then(
        () => undefined,
        (error: unknown) => error
      )
      expect(Bun.inspect(failure)).toContain('lock timeout')
    } finally {
      await run.commit()
    }
  }, 60_000)
})
