/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fence of a journaled write against a close of its run, on PostgreSQL,
 * with two servers: a close (here the periodic close of lapsed runs another
 * server runs) that lands while the owner's write is mid-transaction closes
 * nothing and does not wait; a later one, once the write committed, closes the
 * run, and the owner's next write, after that close, changes nothing. Pinned
 * against a real PostgreSQL testcontainer migrated by the real migrations, with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { RunWriteFenceShape } from '@/application/ports/contracts/run-write-fence'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-write-fence.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

// Bun's 5 s default would end a test before `ANSWERS_WITHIN_MS` could say what waited.
setDefaultTimeout(60_000)

/** The two servers sharing the database. */
const OWNER = '0123456789abcdef.00000000000000aa.0000000000000001'
const PEER = '0123456789abcdef.00000000000000bb.0000000000000002'

const postgres = dialectOf('postgres')

/**
 * How long a statement that waits for no lock may take to answer. One that does wait
 * never answers while the write is held open, so the bound only has to outlast a busy
 * machine: a wide one tells the two apart as surely as a tight one.
 */
const ANSWERS_WITHIN_MS = 10_000

/** Whether `promise` settled within `ms`. */
const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([promise.then(() => true), Bun.sleep(ms).then(() => false)])

describe.skipIf(!dockerReachable)('a fenced write and a close of its run, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The sweeps pick their tables by dialect when they are imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'restock', '{}'::jsonb, '[]'::jsonb)`
    )
    await client.unsafe(`CREATE TABLE public.stock (id text PRIMARY KEY, reserved int)`)
  }, 180_000)

  afterAll(async () => {
    if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = priorDatabaseUrl
    await client?.close()
    await container?.stop()
  })

  /** A run the owner holds, its hold already lapsed (the owner stalled past it). */
  const lapsedRun = async (id: string) => {
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at, owner_server, lease_until)
       VALUES ($1, 'a1', 'running', now(), $2, now() - interval '1 minute')`,
      [id, OWNER]
    )
  }

  const reservedOf = async (id: string): Promise<number | undefined> => {
    const [row] = (await client.unsafe(`SELECT reserved FROM public.stock WHERE id = $1`, [
      id,
    ])) as { reserved: number }[]
    return row?.reserved
  }

  /** The peer's periodic close of the runs whose holds lapsed. */
  const peerCloses = async () => {
    const { closeLapsedRuns } = await import('./automation-run-sweeps')
    const closed = await closeLapsedRuns(drizzle({ client }) as unknown as PortableDb, {
      singleWriter: false,
      error: 'Interrupted',
      owner: PEER,
    })
    return closed.map((run) => run.id)
  }

  const statusOf = async (id: string): Promise<string | undefined> => {
    const [row] = (await client.unsafe(`SELECT status FROM system.automation_runs WHERE id = $1`, [
      id,
    ])) as { status: string }[]
    return row?.status
  }

  /**
   * A journaled write of `fence`'s run: fenced first, then `body`, held open while
   * `during` runs. Released in every case, so a red leaves no transaction behind to
   * fail the tests after it. Answers once the write committed.
   */
  const whileWriteInFlight = async (
    fence: RunWriteFenceShape,
    body: (tx: PortableDb) => Promise<unknown>,
    during: () => Promise<void>
  ): Promise<void> => {
    const { fenceRunWriteIn } = await import('./automation-run-lease')
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    const { promise: written, resolve: wrote } = Promise.withResolvers<void>()
    const committed = drizzle({ client }).transaction(async (tx) => {
      await fenceRunWriteIn(tx as unknown as PortableDb, postgres, fence)
      await body(tx as unknown as PortableDb)
      wrote()
      await held
    })
    try {
      // A write that failed before it was made rejects here instead of never answering.
      await Promise.race([written, committed])
      await during()
    } finally {
      release()
      await committed
    }
  }

  test('a close never lands mid-write: it leaves the run to a later one, after which the next write changes nothing', async () => {
    const { fenceRunWriteIn } = await import('./automation-run-lease')
    await lapsedRun('run-1')
    const lost = { count: 0 }
    const fence = { runId: 'run-1', owner: OWNER, noteLost: () => void (lost.count += 1) }

    await whileWriteInFlight(
      fence,
      (tx) =>
        tx.execute!(
          sql`INSERT INTO public.stock (id, reserved) VALUES ('1', 6)`
        ) as Promise<unknown>,
      async () => {
        // The hold lapsed, yet the write in flight keeps the run its owner's: the close
        // answers while the write is still open, and closes nothing.
        const close = peerCloses()
        expect(await settlesWithin(close, ANSWERS_WITHIN_MS)).toBe(true)
        expect(await close).toEqual([])
        expect(await statusOf('run-1')).toBe('running')
        expect(await reservedOf('1')).toBeUndefined()
      }
    )

    // The write committed; the next close finds the row free, and the write made.
    expect(await reservedOf('1')).toBe(6)
    expect(await peerCloses()).toEqual(['run-1'])
    expect(await statusOf('run-1')).toBe('failed')
    expect(lost.count).toBe(0)

    // The owner's next write, after the close: refused in its transaction.
    const after = drizzle({ client }).transaction(async (tx) => {
      await fenceRunWriteIn(tx as unknown as PortableDb, postgres, fence)
      await tx.execute(`INSERT INTO public.stock (id, reserved) VALUES ('2', 9)`)
    })
    expect(
      await after.then(
        () => 'made',
        () => 'refused'
      )
    ).toBe('refused')
    expect(await reservedOf('2')).toBeUndefined()
    expect(lost.count).toBe(1)
  })

  test('two writes of one run in flight at once never wait for each other', async () => {
    const { fenceRunWriteIn } = await import('./automation-run-lease')
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at, owner_server, lease_until)
       VALUES ('run-2', 'a1', 'running', now(), $1, now() + interval '1 minute')`,
      [OWNER]
    )
    const fence = { runId: 'run-2', owner: OWNER, noteLost: () => undefined }
    await whileWriteInFlight(
      fence,
      async () => undefined,
      async () => {
        // A branch's write beside it passes its fence while the first still holds the row.
        const second = drizzle({ client }).transaction(async (tx) => {
          await fenceRunWriteIn(tx as unknown as PortableDb, postgres, fence)
          return 'fenced'
        })
        expect(await settlesWithin(second, ANSWERS_WITHIN_MS)).toBe(true)
        expect(await second).toBe('fenced')
      }
    )
  })
})
