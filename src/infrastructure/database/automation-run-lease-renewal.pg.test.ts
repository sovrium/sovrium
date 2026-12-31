/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The renewal of a server's holds against the fence of its journaled writes, on
 * PostgreSQL: a write in flight holds its run's row (`FOR SHARE`) until it
 * commits, and the renewal must never wait on it to renew the server's OTHER
 * runs; the run being written is renewed once its write commits. Shared holds
 * join one another while an update waits, so branch writes of one run that
 * overlap without a gap delay its renewal for as long as they last, past its
 * lapse if need be: a peer's close skips the run for all that time, without
 * waiting, so its owner keeps it. Pinned against a real PostgreSQL
 * testcontainer migrated by the real migrations, with `RUN_PG_MIGRATION_TESTS=1`.
 *
 * Run this file in a process of its own, never in one `bun test` with
 * `automation-run-lease.test.ts`: the lease module picks its table schema by
 * dialect once, when it is first imported (`resolveDialectSchema`), and that
 * SQLite file imports it first, so this file's PostgreSQL statements would be
 * built over the SQLite tables. Making the module resolve per call is a change to
 * every module that resolves its tables that way, not to this test.
 */

import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-lease-renewal.pg',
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

describe.skipIf(!dockerReachable)(
  'the renewal of holds and a write in flight, on PostgreSQL',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    let priorDatabaseUrl: string | undefined
    let db: PortableDb

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const url = container.getConnectionUri()
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      // The lease and the sweeps pick their tables by dialect when they are imported.
      priorDatabaseUrl = process.env['DATABASE_URL']
      process.env['DATABASE_URL'] = url
      client = new SQL(url)
      db = drizzle({ client }) as unknown as PortableDb
      await client.unsafe(
        `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'restock', '{}'::jsonb, '[]'::jsonb)`
      )
    }, 180_000)

    afterAll(async () => {
      if (priorDatabaseUrl === undefined) delete process.env['DATABASE_URL']
      else process.env['DATABASE_URL'] = priorDatabaseUrl
      await client?.close()
      await container?.stop()
    })

    /** A running run the owner holds, its hold lapsing `inMs` from now on the database's clock. */
    const heldRun = async (id: string, inMs: number) => {
      await client.unsafe(
        `INSERT INTO system.automation_runs (id, automation_id, status, created_at, owner_server, lease_until)
       VALUES ($1, 'a1', 'running', now(), $2, now() + ($3::int * interval '1 millisecond'))`,
        [id, OWNER, inMs]
      )
    }

    /** How long until run `id`'s hold lapses, in milliseconds on the database's clock. */
    const lapsesIn = async (id: string): Promise<number> => {
      const [row] = (await client.unsafe(
        `SELECT extract(epoch from (lease_until - clock_timestamp())) * 1000 AS ms
         FROM system.automation_runs WHERE id = $1`,
        [id]
      )) as { ms: string | number }[]
      return Number(row?.ms)
    }

    /** The database's clock, in milliseconds since the epoch. */
    const databaseClock = async (): Promise<number> => {
      const [row] = (await client.unsafe(
        `SELECT extract(epoch from clock_timestamp()) * 1000 AS ms`
      )) as { ms: string | number }[]
      return Number(row?.ms)
    }

    /** When run `id`'s hold lapses, on the same clock as {@link databaseClock}. */
    const lapsesAt = async (id: string): Promise<number> => {
      const [row] = (await client.unsafe(
        `SELECT extract(epoch from lease_until) * 1000 AS ms FROM system.automation_runs WHERE id = $1`,
        [id]
      )) as { ms: string | number }[]
      return Number(row?.ms)
    }

    const statusOf = async (id: string): Promise<string | undefined> => {
      const [row] = (await client.unsafe(
        `SELECT status FROM system.automation_runs WHERE id = $1`,
        [id]
      )) as { status: string }[]
      return row?.status
    }

    /** The peer's periodic close of the runs whose holds lapsed. */
    const peerCloses = async () => {
      const { closeLapsedRuns } = await import('./automation-run-sweeps')
      const closed = await closeLapsedRuns(db, {
        singleWriter: false,
        error: 'Interrupted',
        owner: PEER,
      })
      return closed.map((run) => run.id)
    }

    /** The writes a test left open: released after it, so a red holds up no test that follows. */
    const open: { readonly release: () => void; readonly committed: Promise<unknown> }[] = []

    afterEach(async () => {
      const left = open.splice(0)
      left.forEach((write) => write.release())
      await Promise.allSettled(left.map((write) => write.committed))
    })

    /** The owner's journaled write of run `runId`: fenced, then held open until released. */
    const writeInFlight = async (runId: string) => {
      const { fenceRunWriteIn } = await import('./automation-run-lease')
      const fence = { runId, owner: OWNER, noteLost: () => undefined }
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      const { promise: passedFence, resolve: fenced } = Promise.withResolvers<void>()
      const committed = drizzle({ client }).transaction(async (tx) => {
        await fenceRunWriteIn(tx as unknown as PortableDb, postgres, fence)
        fenced()
        await held
      })
      const write = { release, committed }
      open.push(write)
      await Promise.race([passedFence, committed])
      return write
    }

    /** The peer's close, made while a write holds the lapsed run `id`: answered at once, nothing closed. */
    const peerClosesNothingOf = async (id: string) => {
      expect(await lapsesIn(id)).toBeLessThan(0)
      const close = peerCloses()
      expect(await settlesWithin(close, ANSWERS_WITHIN_MS)).toBe(true)
      expect(await close).toEqual([])
      expect(await statusOf(id)).toBe('running')
    }

    test('a write in flight on one run never holds up the renewal of the others', async () => {
      const { renewRunLeases, renewRunLeaseOnceFree } = await import('./automation-run-lease')
      await heldRun('written', 60_000)
      await heldRun('waiting', 1500)
      const write = await writeInFlight('written')

      // The tick renews at once what it can, and names what a write holds.
      const tick = renewRunLeases(db, postgres, OWNER, Date.now())
      expect(await settlesWithin(tick, ANSWERS_WITHIN_MS)).toBe(true)
      const renewal = await tick
      expect([...renewal.held].toSorted()).toEqual(['waiting', 'written'])
      expect(renewal.skipped).toEqual(['written'])
      expect(await lapsesIn('waiting')).toBeGreaterThan(55_000)

      // Past the moment the other run's hold would have lapsed, a peer closes nothing.
      await Bun.sleep(2000)
      expect(await peerCloses()).toEqual([])
      expect(await statusOf('waiting')).toBe('running')

      // The written run is renewed once its write commits, not before.
      const before = await lapsesIn('written')
      const afterWrite = renewRunLeaseOnceFree(db, postgres, OWNER, 'written')
      expect(await settlesWithin(afterWrite, 300)).toBe(false)
      write.release()
      await write.committed
      expect(await afterWrite).toBe(true)
      expect(await lapsesIn('written')).toBeGreaterThan(before)
    })

    test('a run a peer closes while the renewal reads it is neither waited for nor counted as held', async () => {
      const { renewRunLeases } = await import('./automation-run-lease')
      await heldRun('closing', 60_000)
      await heldRun('steady', 60_000)
      // The peer's close holds the row, uncommitted, while the renewal reads it.
      const { promise: held, resolve: release } = Promise.withResolvers<void>()
      const { promise: locked, resolve: lockedNow } = Promise.withResolvers<void>()
      const closed = drizzle({ client }).transaction(async (tx) => {
        await tx.execute(
          sql`UPDATE system.automation_runs SET status = 'failed', owner_server = NULL, lease_until = NULL WHERE id = 'closing'`
        )
        lockedNow()
        await held
      })
      await locked
      // The close commits right after the renewal's one statement answered: the row the
      // statement could not renew is closed by then, not held by a write.
      const racing = new Proxy(db, {
        get: (target, key, receiver) =>
          key === 'execute'
            ? async (query: Parameters<NonNullable<PortableDb['execute']>>[0]) => {
                const answered: unknown = await target.execute?.(query)
                release()
                await closed
                return answered
              }
            : Reflect.get(target, key, receiver),
      })

      const renewal = await renewRunLeases(racing, postgres, OWNER, Date.now())
      expect(renewal.skipped).not.toContain('closing')
      expect(renewal.held).not.toContain('closing')
      expect(renewal.held).toContain('steady')
      expect(await statusOf('closing')).toBe('failed')
    })

    test('the written run, its hold lapsed meanwhile, is closed by no peer during its write and renewed after it', async () => {
      const { renewRunLeaseOnceFree, RUN_LEASE_MS } = await import('./automation-run-lease')
      await heldRun('long-write', 1500)
      const write = await writeInFlight('long-write')
      const renewed = renewRunLeaseOnceFree(db, postgres, OWNER, 'long-write')
      await Bun.sleep(2000)
      // The hold lapsed while the write lasts: the peer's close leaves the run alone, the renewal waits.
      await peerClosesNothingOf('long-write')
      expect(await settlesWithin(renewed, 300)).toBe(false)
      const beforeCommit = await databaseClock()
      write.release()
      await write.committed
      expect(await renewed).toBe(true)
      // Its lapse counts from the write's commit, not from the wait's start two seconds earlier.
      expect(await lapsesAt('long-write')).toBeGreaterThanOrEqual(beforeCommit + RUN_LEASE_MS)
      // The next close finds the hold renewed, and the run its owner's still.
      expect(await peerCloses()).toEqual([])
      expect(await statusOf('long-write')).toBe('running')
    })

    test('branch writes that overlap delay the run’s own renewal, and no close lands in between: the renewal follows the last one', async () => {
      const { renewRunLeaseOnceFree } = await import('./automation-run-lease')
      await heldRun('branches', 1500)
      const first = await writeInFlight('branches')
      const renewed = renewRunLeaseOnceFree(db, postgres, OWNER, 'branches')
      await Bun.sleep(200)
      // A second branch's write passes its fence while the renewal waits: shared holds join.
      const pendingSecond = writeInFlight('branches')
      expect(await settlesWithin(pendingSecond, ANSWERS_WITHIN_MS)).toBe(true)
      const second = await pendingSecond
      first.release()
      await first.committed
      // The first write committed, the second still holds the row: the renewal still waits.
      expect(await settlesWithin(renewed, 300)).toBe(false)
      // The hold lapses meanwhile: a peer's close still closes nothing of the run.
      await Bun.sleep(1200)
      await peerClosesNothingOf('branches')
      second.release()
      await second.committed
      expect(await renewed).toBe(true)
      expect(await peerCloses()).toEqual([])
      expect(await statusOf('branches')).toBe('running')
    })
  }
)
