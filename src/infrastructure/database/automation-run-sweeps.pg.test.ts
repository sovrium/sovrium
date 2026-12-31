/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sweeps that close a run another server left (the boot's close of orphans,
 * the periodic close of lapsed runs, the stuck-run sweep) never wait on a row
 * another transaction holds, on PostgreSQL: they skip it, close nothing of it,
 * and leave it to a later sweep, which closes it once the row is free. Pinned
 * against a real PostgreSQL testcontainer migrated by the real migrations, with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-sweeps.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** The server that left the run, and the one sweeping. */
const OWNER = '0123456789abcdef.00000000000000aa.0000000000000001'
const SWEEPER = '0123456789abcdef.00000000000000bb.0000000000000002'

const ERROR = 'Interrupted: the server stopped during this run'

/** Whether `promise` settled within `ms`. */
const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([promise.then(() => true), Bun.sleep(ms).then(() => false)])

describe.skipIf(!dockerReachable)('the sweeps of runs, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined
  let db: PortableDb

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The sweeps pick their tables by dialect when they are imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    db = drizzle({ client }) as unknown as PortableDb
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'ship-pallets', '{}'::jsonb, '[]'::jsonb)`
    )
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await client.unsafe(`DELETE FROM system.automation_runs`)
  })

  /** A running run of OWNER's, started and triggered an hour ago, its hold lapsed. */
  const lapsedRun = async (id: string) => {
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at, started_at, owner_server, lease_until)
       VALUES ($1, 'a1', 'running', now() - interval '1 hour', now() - interval '1 hour', $2, now() - interval '5 seconds')`,
      [id, OWNER]
    )
  }

  const statusOf = async (id: string): Promise<string | undefined> => {
    const [row] = (await client.unsafe(`SELECT status FROM system.automation_runs WHERE id = $1`, [
      id,
    ])) as { status: string }[]
    return row?.status
  }

  /** The lock requests on the runs table no transaction has been granted. */
  const waitersOnRuns = async (): Promise<number> => {
    const [row] = (await client.unsafe(
      `SELECT count(*)::int AS n FROM pg_locks
        WHERE NOT granted AND (relation = 'system.automation_runs'::regclass OR locktype = 'transactionid')`
    )) as { n: number }[]
    return Number(row?.n ?? 0)
  }

  /** The row of run `id`, locked from another connection (`FOR UPDATE`) until released. */
  const lockedElsewhere = async (id: string) => {
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    const { promise: taken, resolve: lockTaken } = Promise.withResolvers<void>()
    const committed = client.begin(async (tx) => {
      await tx.unsafe(`SELECT id FROM system.automation_runs WHERE id = $1 FOR UPDATE`, [id])
      lockTaken()
      await held
    })
    await taken
    return { release, committed }
  }

  /**
   * The sweep `sweep` run while the run's row is locked elsewhere: it must answer
   * within a second, close nothing and leave no waiter; then, the lock released,
   * the same sweep closes the run. The lock is released in every case, so a
   * sweep that waits still ends.
   */
  const skipsThenCloses = async (
    sweep: () => Promise<ReadonlyArray<{ readonly id: string }>>,
    closedStatus: string
  ) => {
    await lapsedRun('left-behind')
    const lock = await lockedElsewhere('left-behind')
    try {
      const first = sweep()
      expect(await settlesWithin(first, 1000)).toBe(true)
      expect(await waitersOnRuns()).toBe(0)
      expect(await first).toEqual([])
      expect(await statusOf('left-behind')).toBe('running')
    } finally {
      lock.release()
      await lock.committed
    }
    expect((await sweep()).map((run) => run.id)).toEqual(['left-behind'])
    expect(await statusOf('left-behind')).toBe(closedStatus)
  }

  test('the boot’s close of orphans skips a row another transaction holds, and closes it once free', async () => {
    const { closeOrphans } = await import('./automation-run-sweeps')
    await skipsThenCloses(
      () =>
        closeOrphans(db, {
          singleWriter: false,
          startedBefore: new Date(),
          error: ERROR,
          owner: SWEEPER,
        }),
      'failed'
    )
  })

  test('the periodic close of lapsed runs skips a row another transaction holds, and closes it once free', async () => {
    const { closeLapsedRuns } = await import('./automation-run-sweeps')
    await skipsThenCloses(
      () => closeLapsedRuns(db, { singleWriter: false, error: ERROR, owner: SWEEPER }),
      'failed'
    )
  })

  test('the stuck-run sweep skips a row another transaction holds, and closes it once free', async () => {
    const { closeStuckRuns } = await import('./automation-run-sweeps')
    await skipsThenCloses(
      () =>
        closeStuckRuns(
          db,
          { singleWriter: false, owner: SWEEPER },
          {
            cutoffs: [],
            defaultStartedBefore: new Date(),
            error: 'Timed out',
          }
        ),
      'timed-out'
    )
  })

  test('a sweep of several runs closes every free one at once and skips only the one held', async () => {
    const { closeLapsedRuns } = await import('./automation-run-sweeps')
    await lapsedRun('first')
    await lapsedRun('held')
    await lapsedRun('last')
    const lock = await lockedElsewhere('held')
    try {
      const sweep = closeLapsedRuns(db, { singleWriter: false, error: ERROR, owner: SWEEPER })
      expect(await settlesWithin(sweep, 1000)).toBe(true)
      expect((await sweep).map((run) => run.id).toSorted()).toEqual(['first', 'last'])
      expect(await statusOf('held')).toBe('running')
    } finally {
      lock.release()
      await lock.committed
    }
  })

  test('a sweep still waits for nothing it does not close: a run renewed on time is left as it is', async () => {
    const { closeLapsedRuns } = await import('./automation-run-sweeps')
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at, owner_server, lease_until)
       VALUES ('renewed', 'a1', 'running', now(), $1, now() + interval '1 minute')`,
      [OWNER]
    )
    expect(
      await closeLapsedRuns(db, { singleWriter: false, error: ERROR, owner: SWEEPER })
    ).toEqual([])
    expect(await statusOf('renewed')).toBe('running')
  })
})
