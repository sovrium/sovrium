/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one slot of an automation limited to one run at a time, judged against a
 * running run whose row another transaction locks, on PostgreSQL: a hold reads
 * lapsed while its run's writes keep the renewal waiting on that row, so a
 * locked row keeps the slot taken whatever the hold says, and the judgement
 * never waits on it. It asks only for rows whose hold lapsed, so the renewal of
 * a run renewed on time is never held up by a claim. Pinned against a real
 * PostgreSQL testcontainer migrated by the real migrations, with
 * `RUN_PG_MIGRATION_TESTS=1`.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { runMigrations } from '@/infrastructure/database/drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import type { SoleSlotClaimRow } from './automation-run-sole-slot'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'automation-run-sole-slot.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

/** The server whose run is under way, and the one asked for the second run. */
const OWNER = '0123456789abcdef.00000000000000aa.0000000000000001'
const PEER = '0123456789abcdef.00000000000000bb.0000000000000002'
const SWEEPER = '0123456789abcdef.00000000000000cc.0000000000000003'

const postgres = dialectOf('postgres')

/** Whether `promise` settled within `ms`. */
const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> =>
  Promise.race([promise.then(() => true), Bun.sleep(ms).then(() => false)])

describe.skipIf(!dockerReachable)('the one slot of a limit-1 automation, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL
  let priorDatabaseUrl: string | undefined
  let db: PortableDb

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    const url = container.getConnectionUri()
    await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
    // The slot and the lease pick their tables by dialect when they are imported.
    priorDatabaseUrl = process.env['DATABASE_URL']
    process.env['DATABASE_URL'] = url
    client = new SQL(url)
    db = drizzle({ client }) as unknown as PortableDb
    await client.unsafe(
      `INSERT INTO system.automation_definitions (id, name, trigger, actions) VALUES ('a1', 'grant-credit-line', '{}'::jsonb, '[]'::jsonb)`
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

  /** A run of the automation in `status`, the owner's, its hold lapsing `inMs` from now (negative: lapsed). */
  const run = async (id: string, status: string, owner: string, inMs: number) => {
    await client.unsafe(
      `INSERT INTO system.automation_runs (id, automation_id, status, created_at, owner_server, lease_until)
       VALUES ($1, 'a1', $2, now(), $3, now() + ($4::int * interval '1 millisecond'))`,
      [id, status, owner, inMs]
    )
  }

  const statusOf = async (id: string): Promise<string | undefined> => {
    const [row] = (await client.unsafe(`SELECT status FROM system.automation_runs WHERE id = $1`, [
      id,
    ])) as { status: string }[]
    return row?.status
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
   * The peer's claim of the slot for its queued run `runId`, as the run
   * repository makes it: the automation's lock, then the judgement, in one
   * transaction, held open until `hold` settles (by default at once).
   */
  const peerClaims = async (runId: string, hold: Promise<void> = Promise.resolve()) => {
    const { claimSoleSlotRow, lockSoleSlot } = await import('./automation-run-sole-slot')
    const { promise: answered, resolve: answer } = Promise.withResolvers<SoleSlotClaimRow>()
    const statements: string[] = []
    const logged = drizzle({ client, logger: { logQuery: (query) => void statements.push(query) } })
    const committed = logged.transaction(async (tx) => {
      await lockSoleSlot(tx as unknown as PortableTx, 'grant-credit-line')
      answer(
        await claimSoleSlotRow(
          tx as unknown as PortableTx,
          {
            runId,
            automationName: 'grant-credit-line',
            admittedAt: new Date(),
            respectQueued: true,
          },
          PEER
        )
      )
      await hold
    })
    return { judged: answered.then((row) => row.claimed), answered, committed, statements }
  }

  /** The peer's claim for `runId`, started `delayMs` from now and committed; its answer. */
  const claimAfter = async (runId: string, delayMs: number) => {
    await Bun.sleep(delayMs)
    const claim = await peerClaims(runId)
    await claim.committed
    return claim.answered
  }

  const rowOf = async (id: string) => {
    const [row] = (await client.unsafe(
      `SELECT status, error, owner_server, lease_until FROM system.automation_runs WHERE id = $1`,
      [id]
    )) as {
      status: string
      error: string | null
      owner_server: string | null
      lease_until: Date | null
    }[]
    return row
  }

  test('a running run whose hold lapsed and whose row is locked keeps the slot taken, and the claim never waits on it', async () => {
    await run('under-way', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)
    const lock = await lockedElsewhere('under-way')
    try {
      const claim = await peerClaims('asked')
      expect(await settlesWithin(claim.judged, 1000)).toBe(true)
      expect(await claim.judged).toBe(false)
      await claim.committed
      expect(await statusOf('asked')).toBe('queued')
      expect(await statusOf('under-way')).toBe('running')
    } finally {
      lock.release()
      await lock.committed
    }
  })

  test('a running run whose hold lapsed and whose row is free frees the slot, and the claim closes it as interrupted in the same transaction', async () => {
    await run('abandoned', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)

    const { promise: hold, resolve: endClaim } = Promise.withResolvers<void>()
    const claim = await peerClaims('asked', hold)
    expect(await claim.answered).toEqual({
      claimed: true,
      replaced: [{ id: 'abandoned', triggerName: null }],
    })
    // Nothing of it is visible before the claim commits: both land together.
    expect(await statusOf('abandoned')).toBe('running')
    endClaim()
    await claim.committed
    expect(await statusOf('asked')).toBe('running')
    expect(await rowOf('abandoned')).toMatchObject({
      status: 'failed',
      error: 'Interrupted: the server stopped during this run',
      owner_server: null,
      lease_until: null,
    })
  })

  test('the claim costs one statement more only when it replaces a run', async () => {
    await run('asked-alone', 'queued', PEER, 60_000)
    const alone = await peerClaims('asked-alone')
    await alone.committed
    expect(await alone.judged).toBe(true)

    await client.unsafe(`DELETE FROM system.automation_runs`)
    await run('abandoned', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)
    const replacing = await peerClaims('asked')
    await replacing.committed
    expect((await replacing.answered).replaced).toHaveLength(1)

    await client.unsafe(`DELETE FROM system.automation_runs`)
    await run('under-way', 'running', OWNER, 60_000)
    await run('asked-busy', 'queued', PEER, 60_000)
    const busy = await peerClaims('asked-busy')
    await busy.committed
    expect(await busy.judged).toBe(false)

    expect(replacing.statements.length).toBe(alone.statements.length + 1)
    expect(busy.statements.length).toBe(alone.statements.length)
  })

  test('a lapsed run that is not running is never closed by a claim', async () => {
    await run('queued-elsewhere', 'queued', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)

    const claim = await peerClaims('asked')
    await claim.committed
    expect(await claim.answered).toEqual({ claimed: true, replaced: [] })
    expect(await statusOf('queued-elsewhere')).toBe('queued')
  })

  test('a running run under a live hold keeps the slot taken, its row free, and the claim locks nothing of it', async () => {
    const { renewRunLeases } = await import('./automation-run-lease')
    await run('under-way', 'running', OWNER, 60_000)
    await run('asked', 'queued', PEER, 60_000)

    const { promise: hold, resolve: endClaim } = Promise.withResolvers<void>()
    const claim = await peerClaims('asked', hold)
    expect(await claim.judged).toBe(false)
    // While the claim's transaction is still open, the owner's renewal takes the
    // row at once: the judgement held no lock on a run under a live hold.
    const renewal = await renewRunLeases(db, postgres, OWNER, Date.now())
    expect(renewal.held).toEqual(['under-way'])
    expect(renewal.skipped).toEqual([])
    endClaim()
    await claim.committed
    expect(await statusOf('asked')).toBe('queued')
    expect(await statusOf('under-way')).toBe('running')
  })

  test('a lapsed run whose row the claim got is skipped by the renewal only until the claim commits', async () => {
    const { renewRunLeases, renewRunLeaseOnceFree } = await import('./automation-run-lease')
    await run('late', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)

    const { promise: hold, resolve: endClaim } = Promise.withResolvers<void>()
    const claim = await peerClaims('asked', hold)
    expect(await claim.judged).toBe(true)
    // The renewal's first phase never waits on the claim: it skips the row.
    const tick = renewRunLeases(db, postgres, OWNER, Date.now())
    expect(await settlesWithin(tick, 1000)).toBe(true)
    expect((await tick).skipped).toEqual(['late'])
    // Its second phase waits for the claim's transaction, and finds the run taken
    // away once it ends: the claim closed it, so it is never renewed.
    const once = renewRunLeaseOnceFree(db, postgres, OWNER, 'late')
    expect(await settlesWithin(once, 300)).toBe(false)
    endClaim()
    await claim.committed
    expect(await once).toBe(false)
    expect(await statusOf('late')).toBe('failed')
  })

  test('a peer’s sweep while the claim replaces a run closes nothing: the run is closed and told once', async () => {
    const { closeLapsedRuns } = await import('./automation-run-sweeps')
    await run('late', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)
    const { promise: hold, resolve: endClaim } = Promise.withResolvers<void>()
    const claim = await peerClaims('asked', hold)
    expect((await claim.answered).replaced).toHaveLength(1)
    const sweep = { singleWriter: false, error: 'Interrupted', owner: SWEEPER }
    const during = closeLapsedRuns(db, sweep)
    expect(await settlesWithin(during, 1000)).toBe(true)
    expect(await during).toEqual([])
    endClaim()
    await claim.committed
    expect(await closeLapsedRuns(db, sweep)).toEqual([])
    expect(await statusOf('late')).toBe('failed')
  })

  test('a renewal not yet committed keeps its run: the claim skips the row and closes nothing', async () => {
    await run('late', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)
    const { promise: held, resolve: commitRenewal } = Promise.withResolvers<void>()
    const { promise: written, resolve: renewalWritten } = Promise.withResolvers<void>()
    const renewal = client.begin(async (tx) => {
      await tx.unsafe(
        `UPDATE system.automation_runs SET lease_until = now() + interval '1 minute' WHERE id = 'late'`
      )
      renewalWritten()
      await held
    })
    await written
    const during = await peerClaims('asked')
    await during.committed
    expect(await during.answered).toEqual({ claimed: false, replaced: [] })
    commitRenewal()
    await renewal
    const after = await peerClaims('asked')
    await after.committed
    expect(await after.answered).toEqual({ claimed: false, replaced: [] })
    expect(await statusOf('late')).toBe('running')
  })

  test('a renewal queued behind its run’s own long write keeps the row: the claim skips it, then finds it renewed', async () => {
    const { renewRunLeaseOnceFree } = await import('./automation-run-lease')
    await run('late', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)
    // The run's journaled write in flight: its fence holds the row FOR SHARE.
    const { promise: held, resolve: commitWrite } = Promise.withResolvers<void>()
    const { promise: fenced, resolve: fenceTaken } = Promise.withResolvers<void>()
    const write = client.begin(async (tx) => {
      await tx.unsafe(`SELECT 1 FROM system.automation_runs WHERE id = 'late' FOR SHARE`)
      fenceTaken()
      await held
    })
    await fenced
    const once = renewRunLeaseOnceFree(db, postgres, OWNER, 'late')
    expect(await settlesWithin(once, 300)).toBe(false)
    const during = await peerClaims('asked')
    expect(await settlesWithin(during.committed, 1000)).toBe(true)
    expect(await during.answered).toEqual({ claimed: false, replaced: [] })
    commitWrite()
    await write
    expect(await once).toBe(true)
    const after = await peerClaims('asked')
    await after.committed
    expect(await after.answered).toEqual({ claimed: false, replaced: [] })
    expect(await statusOf('late')).toBe('running')
  })

  test('a renewal racing the claim: the run is either renewed and kept, or closed and never renewed', async () => {
    const { renewRunLeases, renewRunLeaseOnceFree } = await import('./automation-run-lease')
    const renew = async (delayMs: number): Promise<boolean> => {
      await Bun.sleep(delayMs)
      const tick = await renewRunLeases(db, postgres, OWNER, Date.now())
      if (tick.skipped.includes('late')) return renewRunLeaseOnceFree(db, postgres, OWNER, 'late')
      return tick.held.includes('late')
    }
    const round = async (index: number) => {
      await client.unsafe(`DELETE FROM system.automation_runs`)
      await run('late', 'running', OWNER, -5000)
      await run('asked', 'queued', PEER, 60_000)
      const [renewed, answered] = await Promise.all([
        renew(index % 3),
        claimAfter('asked', Math.floor(index / 3) % 3),
      ])
      const late = await rowOf('late')
      if (renewed) {
        expect(answered).toEqual({ claimed: false, replaced: [] })
        expect(late).toMatchObject({ status: 'running', owner_server: OWNER })
      } else {
        expect(answered).toEqual({ claimed: true, replaced: [{ id: 'late', triggerName: null }] })
        expect(late).toMatchObject({ status: 'failed', owner_server: null })
      }
      return renewed
    }
    const outcomes = await Array.from({ length: 45 }, (_, index) => index).reduce<
      Promise<readonly boolean[]>
    >(async (previous, index) => [...(await previous), await round(index)], Promise.resolve([]))
    // Staggered starts race both orders; every round met one of the two outcomes above.
    expect(outcomes.length).toBe(45)
  }, 60_000)

  test('a journaled write fenced on the replaced run after the claim commits is refused', async () => {
    const { fenceRunWriteIn } = await import('./automation-run-lease')
    await run('late', 'running', OWNER, -5000)
    await run('asked', 'queued', PEER, 60_000)

    const { promise: hold, resolve: endClaim } = Promise.withResolvers<void>()
    const claim = await peerClaims('asked', hold)
    expect(await claim.judged).toBe(true)
    let lost = false
    const fenced = drizzle({ client }).transaction((tx) =>
      fenceRunWriteIn(tx, postgres, {
        runId: 'late',
        owner: OWNER,
        noteLost: () => {
          lost = true
        },
      })
    )
    // The fence waits for the claim's transaction, then reads the run released.
    expect(await settlesWithin(fenced, 300)).toBe(false)
    endClaim()
    await claim.committed
    await expect(fenced).rejects.toThrow()
    expect(lost).toBe(true)
  })
})
