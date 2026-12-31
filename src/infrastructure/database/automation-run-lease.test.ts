/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which runs a server may close, with several servers on one database. The
 * conditions are portable, so they are pinned here on a migrated in-memory
 * SQLite database whose dialect is told it is shared (`singleWriter: false`),
 * beside the same database read as the one server it really is.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { beforeEach, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { Effect } from 'effect'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import { Database, dialectOf, type Dialect } from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions,
  automationRuns,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { AutomationRunOutcomeRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-outcome-repository-live'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import { drawRunOwnerName } from '@/infrastructure/process/server-life'
import {
  RUN_LEASE_MS,
  renewRunLeases,
  runsTakenAway,
  untilHeldElsewhereLapse,
} from './automation-run-lease'
import { claimSoleSlotRow } from './automation-run-sole-slot'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const MINUTE = 60_000

const migrated = () => {
  const client = new SqliteDatabase(':memory:')
  const local = drizzle({ client })
  migrate(local, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  return local
}

const single: Dialect = dialectOf('sqlite')
const shared: Dialect = { ...single, sql: { ...single.sql, singleWriter: false } }

/** Another server's name: a home of its own. */
const OTHER = '0123456789abcdef.00000000000000aa'

/** The database as the tests read and seed it, and as the repositories receive it. */
let raw: ReturnType<typeof migrated>
let db: PortableDb
let me: string
const bootedAt = new Date(Date.now() - 10 * MINUTE)

beforeEach(async () => {
  raw = migrated()
  db = raw as unknown as PortableDb
  me = drawRunOwnerName()
  await raw.insert(automationDefinitions).values({
    id: 'd-1',
    name: 'invoice-export',
    trigger: { type: 'webhook' },
    actions: [],
  })
})

/** A run row: `running` unless said, created an hour ago unless said. */
const seed = async (
  id: string,
  row: {
    readonly status?: string
    readonly ownerServer?: string | null
    readonly leaseUntil?: Date | null
    readonly createdAt?: Date
    readonly startedAt?: Date
  }
) => {
  await raw.insert(automationRuns).values({
    id,
    automationId: 'd-1',
    status: row.status ?? 'running',
    ownerServer: row.ownerServer ?? null,
    leaseUntil: row.leaseUntil ?? null,
    createdAt: row.createdAt ?? new Date(Date.now() - 60 * MINUTE),
    startedAt: row.startedAt ?? new Date(Date.now() - 60 * MINUTE),
  })
}

const inFuture = () => new Date(Date.now() + RUN_LEASE_MS)
const inPast = () => new Date(Date.now() - MINUTE)

const reap = (dialect: Dialect) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const outcomes = yield* AutomationRunOutcomeRepository
      return yield* outcomes.failOrphanedRuns({ startedBefore: bootedAt, error: 'Interrupted' })
    }).pipe(
      Effect.provide(AutomationRunOutcomeRepositoryLive),
      Effect.provideService(Database, { client: db, dialect }),
      Effect.provideService(RunOwner, { name: me })
    )
  ).then((closed) => closed.map((run) => run.id).toSorted())

const sweepStuck = (dialect: Dialect) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const outcomes = yield* AutomationRunOutcomeRepository
      return yield* outcomes.timeOutStuckRuns({
        cutoffs: [],
        defaultStartedBefore: new Date(Date.now() - 30 * MINUTE),
        error: 'Stuck',
      })
    }).pipe(
      Effect.provide(AutomationRunOutcomeRepositoryLive),
      Effect.provideService(Database, { client: db, dialect }),
      Effect.provideService(RunOwner, { name: me })
    )
  ).then((closed) => closed.map((run) => run.id).toSorted())

const statusOf = async (id: string) =>
  (await raw.select().from(automationRuns)).find((row) => row.id === id)?.status

const ownerOf = async (id: string) =>
  (await raw.select().from(automationRuns)).find((row) => row.id === id)?.ownerServer

const closeLapsed = (dialect: Dialect) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const outcomes = yield* AutomationRunOutcomeRepository
      return yield* outcomes.failLapsedRuns({ error: 'Interrupted' })
    }).pipe(
      Effect.provide(AutomationRunOutcomeRepositoryLive),
      Effect.provideService(Database, { client: db, dialect }),
      Effect.provideService(RunOwner, { name: me })
    )
  ).then((closed) => closed.map((run) => run.id).toSorted())

describe('the reaper on a database other servers share', () => {
  test('leaves the runs a live server holds, its own included', async () => {
    await seed('other-live', { ownerServer: OTHER, leaseUntil: inFuture() })
    await seed('mine', { ownerServer: me, leaseUntil: inPast() })

    expect(await reap(shared)).toEqual([])
    expect(await statusOf('other-live')).toBe('running')
  })

  test('closes a run whose owner stopped renewing its hold', async () => {
    await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast(), status: 'queued' })

    expect(await reap(shared)).toEqual(['other-lapsed'])
    expect(await statusOf('other-lapsed')).toBe('failed')
  })

  test('leaves a run of the same home under another name while its hold runs: two live servers can share a home', async () => {
    const sameHome = `${me.slice(0, 17)}deadbeefdeadbeef`
    await seed('same-home-live', { ownerServer: sameHome, leaseUntil: inFuture() })
    await seed('same-home-lapsed', { ownerServer: sameHome, leaseUntil: inPast() })

    expect(await reap(shared)).toEqual(['same-home-lapsed'])
    expect(await sweepStuck(shared)).toEqual([])
    expect(await statusOf('same-home-live')).toBe('running')
  })

  test('clears the owner of a run it closes, so the server still running it learns it lost it', async () => {
    await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })

    await reap(shared)

    expect(await ownerOf('other-lapsed')).toBeNull()
  })

  test('closes an unowned run triggered before this server started, and only that one', async () => {
    await seed('unowned-old', {})
    await seed('unowned-new', { createdAt: new Date() })

    expect(await reap(shared)).toEqual(['unowned-old'])
  })
})

describe('the reaper on a database one server runs', () => {
  test('closes every run triggered before this server started that an earlier process owned, and releases it', async () => {
    await seed('earlier-process', { ownerServer: OTHER, leaseUntil: inFuture() })
    await seed('unowned-old', {})
    await seed('unowned-new', { createdAt: new Date() })

    expect(await reap(single)).toEqual(['earlier-process', 'unowned-old'])
    // Released: the stop of the server that ran it never counts it as its own close.
    expect(await ownerOf('earlier-process')).toBeNull()
  })

  test('spares the runs of another runtime of this process: a second server booting beside a first', async () => {
    const first = me
    await seed('first-running', { ownerServer: first, leaseUntil: inFuture() })
    await seed('first-queued', { ownerServer: first, leaseUntil: inFuture(), status: 'queued' })
    me = drawRunOwnerName() // the second runtime of this process boots

    expect(await reap(single)).toEqual([])
    expect(await statusOf('first-running')).toBe('running')
    expect(await ownerOf('first-queued')).toBe(first)
  })

  test('a lone server restarting closes its earlier life at once: another process, by name', async () => {
    const earlierLife = `${me.split('.')[0] ?? ''}.00000000000000aa.00000000000000bb`
    await seed('earlier-life', { ownerServer: earlierLife, leaseUntil: inFuture() })

    expect(await reap(single)).toEqual(['earlier-life'])
  })
})

describe('the periodic close of lapsed runs', () => {
  test('on a shared database, closes the queued and running runs of a server that stopped renewing them', async () => {
    await seed('other-running-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })
    await seed('other-queued-lapsed', {
      ownerServer: OTHER,
      leaseUntil: inPast(),
      status: 'queued',
    })
    await seed('other-parked', {
      ownerServer: OTHER,
      leaseUntil: inPast(),
      status: 'waiting-delay',
    })
    await seed('other-live', { ownerServer: OTHER, leaseUntil: inFuture() })
    await seed('mine-lapsed', { ownerServer: me, leaseUntil: inPast() })
    await seed('unowned-old', {})

    expect(await closeLapsed(shared)).toEqual(['other-queued-lapsed', 'other-running-lapsed'])
    expect(await statusOf('other-running-lapsed')).toBe('failed')
    expect(await ownerOf('other-running-lapsed')).toBeNull()
    expect(await statusOf('other-parked')).toBe('waiting-delay')
    expect(await statusOf('mine-lapsed')).toBe('running')
    expect(await statusOf('unowned-old')).toBe('running')
  })

  test('on a database one server runs, closes nothing, not even a run triggered before the boot', async () => {
    // This server's own run, claimed after its boot from a row created before it.
    await seed('mine-from-before-boot', { createdAt: new Date(bootedAt.getTime() - MINUTE) })
    await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })

    expect(await closeLapsed(single)).toEqual([])
    expect(await statusOf('mine-from-before-boot')).toBe('running')
    expect(await statusOf('other-lapsed')).toBe('running')
  })
})

describe('the stuck-run sweep on a database other servers share', () => {
  test('leaves another live server its stuck run, and closes its own and the lapsed ones', async () => {
    await seed('other-live', { ownerServer: OTHER, leaseUntil: inFuture() })
    await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })
    await seed('mine', { ownerServer: me, leaseUntil: inFuture() })
    await seed('unowned', {})

    expect(await sweepStuck(shared)).toEqual(['mine', 'other-lapsed', 'unowned'])
    expect(await sweepStuck(single)).toEqual(['other-live'])
  })
})

describe('renewRunLeases', () => {
  test('renews this server’s queued and running runs in one statement, and nothing else', async () => {
    const stale = inPast()
    await seed('mine-running', { ownerServer: me, leaseUntil: stale })
    await seed('mine-queued', { ownerServer: me, leaseUntil: stale, status: 'queued' })
    await seed('mine-parked', { ownerServer: me, leaseUntil: stale, status: 'waiting-delay' })
    await seed('other', { ownerServer: OTHER, leaseUntil: stale })

    const now = Date.now()
    const renewal = await renewRunLeases(db, single, me, now)
    expect([...renewal.held].toSorted()).toEqual(['mine-queued', 'mine-running'])
    // One writer and no row locks: nothing is ever skipped there.
    expect(renewal.skipped).toEqual([])

    const rows = await raw.select().from(automationRuns)
    const leaseOf = (id: string) => rows.find((row) => row.id === id)?.leaseUntil?.getTime()
    expect(leaseOf('mine-running')).toBe(now + RUN_LEASE_MS)
    expect(leaseOf('mine-queued')).toBe(now + RUN_LEASE_MS)
    expect(leaseOf('mine-parked')).toBe(stale.getTime())
    expect(leaseOf('other')).toBe(stale.getTime())
  })
})

/** Run `use` against the run repository over the shared test database. */
const runs = <A>(
  use: (repository: AutomationRunRepository['Service']) => Effect.Effect<A, unknown>
) =>
  Effect.runPromise(
    Effect.flatMap(Effect.service(AutomationRunRepository), use).pipe(
      Effect.provide(AutomationRunRepositoryLive),
      Effect.provideService(Database, { client: db, dialect: shared }),
      Effect.provideService(RunOwner, { name: me })
    )
  )

describe('a run row this server writes', () => {
  test('names this server and holds the run for a lease when it is queued or running', async () => {
    const before = Date.now()
    const queued = await runs((repository) =>
      repository.create({ automationId: 'd-1', status: 'queued' })
    )
    const ended = await runs((repository) =>
      repository.create({ automationId: 'd-1', status: 'completed' })
    )

    const rows = await raw.select().from(automationRuns)
    const queuedRow = rows.find((row) => row.id === queued.id)
    expect(queuedRow?.ownerServer).toBe(me)
    expect(queuedRow?.leaseUntil?.getTime()).toBeGreaterThanOrEqual(before + RUN_LEASE_MS)
    expect(rows.find((row) => row.id === ended.id)?.ownerServer).toBeNull()
  })

  test('never moves a run another server already closed', async () => {
    await seed('closed', { status: 'failed', ownerServer: OTHER })

    const resurrected = await runs((repository) =>
      repository.updateStatus({ id: 'closed', status: 'running' })
    )
    const finalised = await runs((repository) =>
      repository.finaliseRun({ id: 'closed', status: 'completed', completedAt: new Date() })
    )

    expect(resurrected).toBeUndefined()
    expect(finalised).toBeUndefined()
    expect(await statusOf('closed')).toBe('failed')
  })

  test('takes a run over when it is admitted to run here', async () => {
    await seed('queued-elsewhere', { status: 'queued', ownerServer: OTHER, leaseUntil: inPast() })

    await runs((repository) =>
      repository.updateStatus({ id: 'queued-elsewhere', status: 'running' })
    )

    const row = (await raw.select().from(automationRuns)).find((r) => r.id === 'queued-elsewhere')
    expect(row?.ownerServer).toBe(me)
    expect(row?.leaseUntil?.getTime()).toBeGreaterThan(Date.now())
  })
})

describe('runsTakenAway', () => {
  test('names the runs a sweep closed or a cancel ended or another server took, never one this server ended', async () => {
    await seed('swept', { status: 'failed', ownerServer: null })
    await seed('cancelled-elsewhere', { status: 'cancelled', ownerServer: me })
    await seed('taken-over', { ownerServer: OTHER, leaseUntil: inFuture() })
    await seed('ended-here', { status: 'completed', ownerServer: me })
    await seed('still-mine', { ownerServer: me, leaseUntil: inFuture() })

    const ids = ['swept', 'cancelled-elsewhere', 'taken-over', 'ended-here', 'still-mine', 'gone']
    expect([...(await runsTakenAway(db, me, ids))].toSorted()).toEqual([
      'cancelled-elsewhere',
      'swept',
      'taken-over',
    ])
    expect(await runsTakenAway(db, me, [])).toEqual([])
  })
})

/** Claim the one slot of `invoice-export` for the queued run `runId`; answers whether it moved. */
const claim = async (runId: string, respectQueued = true) =>
  (
    await claimSoleSlotRow(
      db,
      { runId, automationName: 'invoice-export', admittedAt: new Date(), respectQueued },
      me
    )
  ).claimed

/** This server's run, queued now, waiting for the slot. */
const mineQueued = () =>
  seed('mine', { status: 'queued', ownerServer: me, leaseUntil: inFuture(), createdAt: new Date() })

describe('the one slot of an automation limited to one run, across servers', () => {
  test('is taken when no other run of the automation holds it, and the run is then running here', async () => {
    await mineQueued()
    await seed('done', { status: 'completed', ownerServer: OTHER })

    expect(await claim('mine')).toBe(true)
    expect(await statusOf('mine')).toBe('running')
    expect(await ownerOf('mine')).toBe(me)
  })

  test('is not taken while another server runs one under a live hold, and is once that hold lapsed', async () => {
    await mineQueued()
    await seed('elsewhere', { ownerServer: OTHER, leaseUntil: inFuture() })

    expect(await claim('mine')).toBe(false)
    expect(await statusOf('mine')).toBe('queued')

    await raw
      .update(automationRuns)
      .set({ leaseUntil: inPast() })
      .where(eq(automationRuns.id, 'elsewhere'))
    expect(await claim('mine')).toBe(true)
  })

  test('honours a run the runtime before a reload still holds: the hold is read, not the name', async () => {
    const before = me
    await seed('old-runtime', { ownerServer: before, leaseUntil: inFuture() })
    me = drawRunOwnerName() // the reload boots the new runtime under a new name
    await mineQueued()

    expect(await claim('mine')).toBe(false)
  })

  test('waits behind a run another server queued earlier, unless told to stop deferring', async () => {
    await seed('earlier-elsewhere', {
      status: 'queued',
      ownerServer: OTHER,
      leaseUntil: inFuture(),
      createdAt: new Date(Date.now() - MINUTE),
    })
    await mineQueued()

    expect(await claim('mine')).toBe(false)
    expect(await claim('mine', false)).toBe(true)
  })

  test('never waits behind a run of its own server, which its own slot already orders', async () => {
    await seed('earlier-here', {
      status: 'queued',
      ownerServer: me,
      leaseUntil: inFuture(),
      createdAt: new Date(Date.now() - MINUTE),
    })
    await mineQueued()

    expect(await claim('mine')).toBe(true)
  })

  test('moves nothing but a queued run: a run cancelled while it waited stays cancelled', async () => {
    await seed('cancelled', { status: 'cancelled', ownerServer: me })

    expect(await claim('cancelled')).toBe(false)
    expect(await statusOf('cancelled')).toBe('cancelled')
  })
})

/** A stop's close as the use-case makes it: the runs it still owns read, then closed. */
const closeAtStop = (
  dialect: Dialect,
  stopped: readonly string[],
  owner: string = me,
  alive: readonly string[] = []
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const outcomes = yield* AutomationRunOutcomeRepository
      const closing = yield* outcomes.ownRunsUnderWay({ owner, except: alive })
      return yield* outcomes.closeOwnRunsAtStop({
        stopped,
        closing: closing.map((run) => run.id),
        owner,
        error: 'Interrupted',
      })
    }).pipe(
      Effect.provide(AutomationRunOutcomeRepositoryLive),
      Effect.provideService(Database, { client: db, dialect }),
      Effect.provideService(RunOwner, { name: me })
    )
  ).then(({ settled, closed }) => ({
    settled: settled.map((run) => run.id).toSorted(),
    closed: closed.map((run) => run.id).toSorted(),
  }))

const errorOf = async (id: string) =>
  (await raw.select().from(automationRuns)).find((row) => row.id === id)?.error

describe('the close of its own runs at a server stop', () => {
  for (const [engine, dialect] of [
    ['a database one server runs', single],
    ['a shared database', shared],
  ] as const) {
    test(`on ${engine}, releases the runs it stopped that closed themselves, and closes the rest it owns`, async () => {
      // Stopped, then closed by its own guard: failed as interrupted, still owned here.
      await seed('stopped-closed', { ownerServer: me, status: 'failed' })
      await raw
        .update(automationRuns)
        .set({ error: 'Interrupted' })
        .where(eq(automationRuns.id, 'stopped-closed'))
      // Stopped, but it ended on its own within the grace.
      await seed('stopped-completed', { ownerServer: me, status: 'completed' })
      // Queued here, never executed: no fiber closed it.
      await seed('mine-queued', { ownerServer: me, leaseUntil: inFuture(), status: 'queued' })
      await seed('mine-running', { ownerServer: me, leaseUntil: inFuture() })
      await seed('mine-parked', { ownerServer: me, status: 'waiting-approval' })
      await seed('other-live', { ownerServer: OTHER, leaseUntil: inFuture() })
      await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })

      expect(await closeAtStop(dialect, ['stopped-closed', 'stopped-completed'])).toEqual({
        settled: ['stopped-closed'],
        closed: ['mine-queued', 'mine-running'],
      })
      expect(await ownerOf('stopped-closed')).toBeNull()
      expect(await ownerOf('mine-queued')).toBeNull()
      expect(await statusOf('mine-running')).toBe('failed')
      expect(await errorOf('mine-running')).toBe('Interrupted')
      expect(await statusOf('stopped-completed')).toBe('completed')
      expect(await statusOf('mine-parked')).toBe('waiting-approval')
      expect(await statusOf('other-live')).toBe('running')
      expect(await statusOf('other-lapsed')).toBe('running')
    })
  }

  test('never counts a run another road closed first, so it is told once', async () => {
    // A peer's boot closed it once this one's hold lapsed: released by that close.
    const stopping = me
    await seed('closed-by-a-boot', { ownerServer: stopping, leaseUntil: inPast() })
    me = drawRunOwnerName()
    expect(await reap(shared)).toEqual(['closed-by-a-boot'])

    expect(await closeAtStop(shared, ['closed-by-a-boot'], stopping)).toEqual({
      settled: [],
      closed: [],
    })
  })

  test('closes only the runs of the server it names, never those of a later boot in the same process', async () => {
    const earlierLife = me
    await seed('earlier-running', { ownerServer: earlierLife, leaseUntil: inFuture() })
    const laterLife = drawRunOwnerName()
    await seed('later-running', { ownerServer: laterLife, leaseUntil: inFuture() })

    expect(await closeAtStop(shared, [], earlierLife)).toEqual({
      settled: [],
      closed: ['earlier-running'],
    })
    expect(await statusOf('later-running')).toBe('running')
  })

  test('leaves a run it still executes, started since the stop began, to its own end', async () => {
    await seed('mine-running', { ownerServer: me, leaseUntil: inFuture() })
    await seed('started-since', { ownerServer: me, leaseUntil: inFuture() })

    expect(await closeAtStop(shared, [], me, ['started-since'])).toEqual({
      settled: [],
      closed: ['mine-running'],
    })
    expect(await statusOf('started-since')).toBe('running')
    expect(await ownerOf('started-since')).toBe(me)
  })

  test('closes only the runs it read: one that turned up after the read stays under way', async () => {
    await seed('read-before', { ownerServer: me, leaseUntil: inFuture() })
    const outcomes =
      (dialect: Dialect) =>
      <A, E>(program: Effect.Effect<A, E, AutomationRunOutcomeRepository>) =>
        Effect.runPromise(
          program.pipe(
            Effect.provide(AutomationRunOutcomeRepositoryLive),
            Effect.provideService(Database, { client: db, dialect }),
            Effect.provideService(RunOwner, { name: me })
          )
        )
    const closing = await outcomes(shared)(
      AutomationRunOutcomeRepository.use((repository) =>
        repository.ownRunsUnderWay({ owner: me, except: [] })
      )
    )
    await seed('turned-up-after', { ownerServer: me, leaseUntil: inFuture() })
    const { closed } = await outcomes(shared)(
      AutomationRunOutcomeRepository.use((repository) =>
        repository.closeOwnRunsAtStop({
          stopped: [],
          closing: closing.map((run) => run.id),
          owner: me,
          error: 'Interrupted',
        })
      )
    )

    expect(closed.map((run) => run.id)).toEqual(['read-before'])
    expect(await statusOf('turned-up-after')).toBe('running')
  })

  test('a second stop finds nothing: every run it closed is released', async () => {
    await seed('mine-running', { ownerServer: me, leaseUntil: inFuture() })
    await closeAtStop(shared, [])

    expect(await closeAtStop(shared, ['mine-running'])).toEqual({ settled: [], closed: [] })
  })
})

describe('untilHeldElsewhereLapse', () => {
  test('answers how long until the latest live hold of another server lapses', async () => {
    await seed('other-soon', { ownerServer: OTHER, leaseUntil: new Date(Date.now() + 10_000) })
    await seed('other-later', { ownerServer: OTHER, leaseUntil: new Date(Date.now() + 40_000) })
    await seed('other-parked', {
      ownerServer: OTHER,
      leaseUntil: new Date(Date.now() + 90_000),
      status: 'waiting-delay',
    })
    await seed('mine', { ownerServer: me, leaseUntil: new Date(Date.now() + 90_000) })

    const ms = await untilHeldElsewhereLapse(db, me)
    expect(ms).toBeGreaterThan(35_000)
    expect(ms).toBeLessThanOrEqual(40_000)
  })

  test('answers nothing when no other server holds a run under way', async () => {
    await seed('other-lapsed', { ownerServer: OTHER, leaseUntil: inPast() })
    await seed('mine', { ownerServer: me, leaseUntil: inFuture() })
    await seed('unowned', {})

    expect(await untilHeldElsewhereLapse(db, me)).toBeUndefined()
  })
})
