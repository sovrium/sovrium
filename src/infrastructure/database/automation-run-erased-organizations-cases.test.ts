/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run of a job serving every organisation keeps nothing of one that is erased,
 * whichever comes first: the end of the run or the erasure. A run that ends by
 * itself, one that pauses, one its server left and another closes at its next
 * start, and one the erasure never reached.
 *
 * This file only declares the cases. A test file per engine runs them, since the
 * modules under test pick their tables by dialect as they are imported.
 */

import { beforeEach, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { RunOwner } from '@/application/ports/services/run-owner'
import {
  everyOrganizationSince,
  INDEXED_REF,
  ORGANIZATION_REF,
  SINCE_UNKNOWN,
} from '@/domain/models/app/automations/run-named-people-service'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import type { RunPeopleApp } from '@/domain/models/app/automations/run-named-people-service'

const app = {
  auth: { organizations: {} },
  tables: [],
  automations: [
    { name: 'nightly', organizations: 'all', triggers: [{ type: 'webhook', path: 'nightly' }] },
  ],
} as unknown as RunPeopleApp

/** The modules under test, imported once the engine is known. */
const underTest = async () => ({
  ...(await import('./automation-run-erasure-sweep')),
  ...(await import('./account-purge-runs')),
  ...(await import('./organizations/organization-erasure-runs')),
  ...(await import('./organizations/organization-erasure-wait')),
  ...(await import('./organizations/organization-hold')),
  ...(await import('./repositories/automations/automation-run-repository-live')),
  ...(await import('./repositories/automations/automation-run-outcome-repository-live')),
})

const HOUR = 3_600_000
const OWNER = { name: 'a7c1e0f2b3d4c5e6.0123456789abcdef.00000000000000aa' }
/** What a run read: any word of it left says that the run was not emptied. */
const READ = { note: 'two spots, one shelf' }

type Finalised = Parameters<AutomationRunRepository['Service']['finaliseRun']>[0]

/** What each engine's file drives the history through. */
export const historyWith = (databaseOf: () => DatabaseService) => {
  const run = (query: ReturnType<typeof sql>, database = databaseOf()) =>
    executeRawOn(database.dialect.kind, database.client, query)
  const table = (name: string) => databaseOf().dialect.sql.systemTableRef(name)
  const organizations = () => databaseOf().dialect.sql.authTableRef('organization')
  const json = (value: unknown) => databaseOf().dialect.sql.bindJsonb(value)
  const instant = (ms: number) =>
    databaseOf().dialect.kind === 'sqlite' ? ms : new Date(ms).toISOString()
  const provided = async <A, E>(
    program: Effect.Effect<A, E, AutomationRunRepository | AutomationRunOutcomeRepository>,
    database = databaseOf()
  ): Promise<A> => {
    const { AutomationRunRepositoryLive, AutomationRunOutcomeRepositoryLive } = await underTest()
    return Effect.runPromise(
      program.pipe(
        Effect.provide(
          Layer.mergeAll(AutomationRunRepositoryLive, AutomationRunOutcomeRepositoryLive)
        ),
        Effect.provideService(Database, database),
        Effect.provideService(RunOwner, OWNER)
      )
    )
  }

  const mark = async (id: string, database = databaseOf()) =>
    (await underTest()).markErasing(database, id, new Date())
  const pass = async (id: string) => (await underTest()).forgetRunsThatRead(databaseOf(), app, id)
  /** The erasure waits, once marked, for the runs being written. */
  const wait = async () => (await underTest()).runsBeingWrittenEnded(databaseOf())
  /** The last word of an erasure: its end is dated, and the organisation is gone. */
  const finish = async (id: string, endedAt = Date.now(), database = databaseOf()) =>
    database.client.transaction(async (tx) => {
      const on = { ...database, client: tx as unknown as DatabaseService['client'] }
      await run(
        sql`INSERT INTO ${table('organization_closures')} (organization_id, closed_at, erased_at) VALUES (${id}, ${instant(1)}, ${instant(endedAt)})`,
        on
      )
      await run(sql`DELETE FROM ${organizations()} WHERE id = ${id}`, on)
    })

  return {
    run,
    table,
    mark,
    pass,
    finish,
    /** Delete a record of `id` in the table `projects`, as its erasure does. */
    deleteRecord: async (id: string) => {
      const { scrubRunsReading, readersOf } = await underTest()
      const { client, dialect } = databaseOf()
      return client.transaction((tx) =>
        scrubRunsReading({ tx, dialect }, new Map([['projects', new Set(['7'])]]), readersOf([id]))
      )
    },
    /** File the run `id` under the organisation `owner`. */
    own: (id: string, owner: string) =>
      run(sql`UPDATE ${table('automation_runs')} SET organization_id = ${owner} WHERE id = ${id}`),
    sweep: async () => (await underTest()).holdErasuresOverRuns(databaseOf(), app),
    clear: async () => {
      for (const name of [
        'automation_approval_requests',
        'automation_run_refs',
        'automation_run_writes',
        'automation_run_steps',
        'automation_runs',
        'organization_closures',
      ])
        await run(sql`DELETE FROM ${table(name)}`)
      await run(sql`DELETE FROM ${organizations()}`)
      for (const id of ['bakery', 'florist'])
        await run(
          sql`INSERT INTO ${organizations()} (id, name, slug, created_at) VALUES (${id}, ${id}, ${id}, ${instant(0)})`
        )
    },
    /** Erase the organisation `id`, but for `skipping` the look over the runs. */
    erase: async (id: string, { skipping = false, endedAt = Date.now() } = {}) => {
      await mark(id)
      await wait()
      if (!skipping) await pass(id)
      await finish(id, endedAt)
    },
    /** A run under way for an hour, with the step it wrote before a wait. */
    underWay: async (
      id: string,
      {
        from,
        relay,
        began = Date.now() - HOUR,
      }: { readonly from?: string; readonly relay?: string; readonly began?: number } = {}
    ) => {
      const data = { ...READ, ...(from === undefined ? {} : { inOrganization: from }) }
      await run(
        sql`INSERT INTO ${table('automation_runs')} (id, automation_id, status, trigger_data, relay, started_at, created_at)
            VALUES (${id}, 'nightly', 'running', ${json(data)}, ${relay === undefined ? sql`NULL` : json({ run: relay, through: 0 })}, ${instant(began)}, ${instant(began)})`
      )
      await run(
        sql`INSERT INTO ${table('automation_run_steps')} (id, run_id, action_name, step_index, status, output)
            VALUES (${`${id}-0`}, ${id}, 'read', 0, 'completed', ${json(READ)})`
      )
    },
    index: (id: string, name: string, record: string) =>
      run(
        sql`INSERT INTO ${table('automation_run_refs')} (run_id, table_name, record_id) VALUES (${id}, ${name}, ${record})`
      ),
    /** The agent of the run `id` asked for an approval. */
    asked: (id: string) =>
      run(
        sql`INSERT INTO ${table('automation_approval_requests')} (id, agent_run_id, step_index, status, message, created_at)
            VALUES (${`call-${id}`}, ${id}, 0, 'approved', ${READ.note}, ${instant(Date.now())})`
      ),
    /** Another server closes the run `id`, and asks whether it holds what is erased. */
    close: async (id: string, database = databaseOf()) => {
      await run(sql`UPDATE ${table('automation_runs')} SET status = 'failed' WHERE id = ${id}`)
      await provided(
        AutomationRunRepository.use((runs) => runs.forgetErasedReads([id])),
        database
      )
    },
    /** The next start of a server: it closes what the one before it left. */
    restart: () =>
      provided(
        Effect.gen(function* () {
          const outcomes = yield* AutomationRunOutcomeRepository
          const closed = yield* outcomes.failOrphanedRuns({
            startedBefore: new Date(),
            error: 'Interrupted',
          })
          const runs = yield* AutomationRunRepository
          yield* runs.forgetErasedReads(closed.map(({ id }) => id))
          return closed.map(({ id }) => id)
        })
      ),
    end: (
      id: string,
      read: readonly string[],
      more: Partial<Finalised> = {},
      database = databaseOf()
    ) =>
      provided(
        AutomationRunRepository.use((runs) =>
          runs.finaliseRun({
            id,
            status: 'completed',
            completedAt: new Date(),
            steps: [{ actionName: 'write', stepIndex: 1, status: 'success', output: READ }],
            refs: read.map((record) => ({ table: ORGANIZATION_REF, record })),
            forgetsErased: true,
            ...more,
          })
        ),
        database
      ),
    hold: (read: readonly string[]) =>
      provided(
        AutomationRunRepository.use((runs) =>
          runs.create({
            automationId: 'nightly',
            status: 'held',
            triggerData: READ,
            refs: read.map((record) => ({ table: ORGANIZATION_REF, record })),
            forgetsErased: true,
          })
        )
      ),
    /** The status of the run `id`, and whether anything of what it read is left in it. */
    look: async (id: string) => {
      const [row] = await run(
        sql`SELECT status, CAST(trigger_data AS TEXT) AS data FROM ${table('automation_runs')} WHERE id = ${id}`
      )
      const steps = await run(
        sql`SELECT CAST(output AS TEXT) AS output FROM ${table('automation_run_steps')} WHERE run_id = ${id}`
      )
      const asked = await run(
        sql`SELECT message FROM ${table('automation_approval_requests')} WHERE agent_run_id = ${id}`
      )
      const left = [
        row?.['data'],
        ...steps.map((s) => s['output']),
        ...asked.map((q) => q['message']),
      ]
      const kept = left.filter((value) => String(value).includes(READ.note)).length
      return { status: String(row?.['status']), kept }
    },
  }
}

/** What a run that read them all since `began` notes. */
const everyone = (began = Date.now() - HOUR) => [everyOrganizationSince(began)]

/** The ways the two happen: the run closed at the next start first, or the erasure. */
const ORDERS = ['closed, then erased', 'erased, then closed'] as const

export const erasedOrganizationCases = (databaseOf: () => DatabaseService) => {
  const h = historyWith(databaseOf)
  /** A run waiting for an approval or ended, that read all of `projects`, naming `read`. */
  const reads = async (id: string, read: readonly string[], more: Partial<Finalised> = {}) => {
    await h.underWay(id)
    await h.end(id, read, more)
    await h.index(id, 'projects', '*')
  }
  /** Erase the bakery, and close what a server left, in the order said. */
  const both = async (order: (typeof ORDERS)[number]) => {
    if (order === 'closed, then erased') await h.restart()
    await h.erase('bakery')
    if (order === 'erased, then closed') await h.restart()
  }

  beforeEach(() => h.clear())

  describe.each(ORDERS)('a run its server left, %s', (order) => {
    test('keeps nothing of the organisation whose event started it, and all of another', async () => {
      await h.underWay('hers', { from: 'bakery' })
      await h.underWay('theirs', { from: 'florist' })
      await h.underWay('nobodys')
      await both(order)
      expect(await h.look('hers')).toEqual({ status: 'failed', kept: 0 })
      expect(await h.look('theirs')).toEqual({ status: 'failed', kept: 2 })
      expect(await h.look('nobodys')).toEqual({ status: 'failed', kept: 2 })
    })

    test('is emptied when it cannot say whose data it holds', async () => {
      await h.underWay('handed', { relay: 'another-run' })
      await h.underWay('resumed')
      await h.index('resumed', INDEXED_REF, '')
      await h.underWay('asked')
      await h.asked('asked')
      await both(order)
      for (const id of ['handed', 'resumed', 'asked'])
        expect(await h.look(id), id).toEqual({ status: 'failed', kept: 0 })
    })
  })

  test('a run its server left keeps all it held while no organisation is erased', async () => {
    await h.underWay('handed', { relay: 'another-run', from: 'bakery' })
    expect(await h.restart()).toEqual(['handed'])
    await h.sweep()
    expect(await h.look('handed')).toEqual({ status: 'failed', kept: 2 })
  })

  test('a run that ends before the erasure is emptied by it, others it read included', async () => {
    for (const id of ['one', 'every', 'other']) await h.underWay(id)
    await h.end('one', ['bakery'])
    await h.end('every', ['florist', 'bakery'])
    await h.end('other', ['florist'])
    await h.erase('bakery')
    expect(await h.look('one')).toEqual({ status: 'completed', kept: 0 })
    expect(await h.look('every')).toEqual({ status: 'completed', kept: 0 })
    expect(await h.look('other')).toEqual({ status: 'completed', kept: 3 })
  })

  describe('a run that read every organisation', () => {
    test('is emptied, whether it ended before the erasure, during it or after its end', async () => {
      for (const id of ['before', 'during', 'after']) await h.underWay(id)
      await h.end('before', everyone())
      await h.mark('bakery')
      await h.end('during', everyone())
      await h.pass('bakery')
      await h.finish('bakery')
      await h.end('after', everyone())
      for (const id of ['before', 'during', 'after'])
        expect(await h.look(id), id).toEqual({ status: 'completed', kept: 0 })
    })

    test('keeps what it read when it began once every erasure had ended', async () => {
      const ended = Date.now() - 2 * HOUR
      await h.erase('bakery', { endedAt: ended })
      await h.underWay('later')
      await h.end('later', everyone())
      await h.underWay('waits')
      const park = { resumeAt: new Date(Date.now() + HOUR), cursor: { at: 1 } }
      await h.end('waits', everyone(), { status: 'waiting-delay', park })
      await h.sweep()
      expect(await h.look('later')).toEqual({ status: 'completed', kept: 3 })
      expect((await h.look('waits')).status).toBe('waiting-delay')
      expect((await h.look('waits')).kept).toBeGreaterThan(0)
    })

    test('that began seconds after an erasure keeps it where one clock says so', async () => {
      const ended = Date.now() - HOUR
      await h.erase('bakery', { endedAt: ended })
      const began = { justBefore: ended - 1, aSecondAfter: ended + 1000, later: ended + 10_000 }
      for (const [id, at] of Object.entries(began)) {
        await h.underWay(id)
        await h.end(id, everyone(at))
      }
      expect((await h.look('justBefore')).kept).toBe(0)
      // Two servers on PostgreSQL may tell the time seconds apart.
      const second = databaseOf().dialect.kind === 'sqlite' ? 3 : 0
      expect((await h.look('aSecondAfter')).kept).toBe(second)
      expect((await h.look('later')).kept).toBe(3)
    })

    test('is emptied by an erasure that stopped halfway, until one finishes it', async () => {
      await h.mark('bakery')
      await h.underWay('meanwhile')
      await h.end('meanwhile', everyone(Date.now()))
      expect((await h.look('meanwhile')).kept).toBe(0)
    })

    test('is emptied by the run sweep when the erasure stopped before reaching it', async () => {
      await h.underWay('left')
      await h.end('left', everyone())
      await h.erase('bakery', { skipping: true })
      await h.sweep()
      expect(await h.look('left')).toEqual({ status: 'completed', kept: 0 })
    })
  })

  describe('a run that read a whole table, once a record of an organisation goes', () => {
    const waiting = { status: 'waiting-approval' } as const

    test('stays, and goes on waiting, when it read others alone or belongs to one', async () => {
      await reads('others', ['florist'])
      await reads('othersWaits', ['florist'], waiting)
      await reads('theirs', [])
      await reads('theirsWaits', [], waiting)
      for (const id of ['theirs', 'theirsWaits']) await h.own(id, 'florist')
      await h.deleteRecord('bakery')
      expect(await h.look('others')).toEqual({ status: 'completed', kept: 3 })
      expect(await h.look('theirs')).toEqual({ status: 'completed', kept: 3 })
      for (const id of ['othersWaits', 'theirsWaits'])
        expect(await h.look(id), id).toEqual({ status: 'waiting-approval', kept: 3 })
    })

    test('is emptied, and cancelled when it waits, when it may hold the record', async () => {
      await reads('hers', ['florist', 'bakery'])
      await reads('everybodys', [everyOrganizationSince(Date.now())], waiting)
      await reads('unsaid', [])
      await h.deleteRecord('bakery')
      expect(await h.look('hers')).toEqual({ status: 'completed', kept: 0 })
      expect(await h.look('everybodys')).toEqual({ status: 'cancelled', kept: 0 })
      expect(await h.look('unsaid')).toEqual({ status: 'completed', kept: 0 })
    })
  })

  test('a run its server left is as old as the first of the runs that handed it a value', async () => {
    const now = Date.now()
    await h.erase('bakery', { endedAt: now - 2 * HOUR })
    await h.underWay('old', { began: now - 3 * HOUR })
    await h.underWay('middle', { relay: 'old', began: now - HOUR })
    await h.underWay('ofOld', { relay: 'middle', began: now - HOUR })
    await h.underWay('recent', { began: now - HOUR })
    await h.underWay('ofRecent', { relay: 'recent', began: now - HOUR })
    await h.underWay('ofUnknown', { relay: 'gone', began: now - HOUR })
    await h.restart()
    for (const [id, kept] of [
      ['ofOld', 0],
      ['ofRecent', 2],
      ['ofUnknown', 0],
    ] as const)
      expect(await h.look(id), id).toEqual({ status: 'failed', kept })
  })

  test('a run under way as the erasure passes is left alone, and forgets as it ends', async () => {
    await h.underWay('going')
    await h.index('going', ORGANIZATION_REF, 'bakery')
    await h.mark('bakery')
    await h.pass('bakery')
    expect(await h.look('going')).toEqual({ status: 'running', kept: 2 })
    await h.end('going', [])
    expect(await h.look('going')).toEqual({ status: 'completed', kept: 0 })
  })

  test('a run that pauses once the erasure began is cancelled, as one that already waited', async () => {
    await h.underWay('waits')
    const until = { resumeAt: new Date(Date.now() + HOUR), cursor: { at: 1 } }
    await h.end('waits', ['bakery'], { status: 'waiting-delay', park: until })
    expect((await h.look('waits')).status).toBe('waiting-delay')
    await h.erase('bakery')
    await h.underWay('pauses')
    await h.end('pauses', ['bakery'], { status: 'waiting-delay', park: until })
    for (const id of ['waits', 'pauses'])
      expect(await h.look(id), id).toEqual({ status: 'cancelled', kept: 0 })
  })

  test('a run held back before it starts is discarded, whichever comes first', async () => {
    const before = await h.hold(['bakery'])
    await h.erase('bakery')
    const after = await h.hold(['bakery'])
    const other = await h.hold(['florist'])
    for (const { id } of [before, after])
      expect(await h.look(id)).toEqual({ status: 'cancelled', kept: 0 })
    expect(await h.look(other.id)).toEqual({ status: 'held', kept: 1 })
  })

  test('the run sweep empties what an erasure stopped before reaching', async () => {
    for (const id of ['named', 'untold', 'other', 'unread'])
      await h.underWay(id, { from: 'florist' })
    await h.end('named', ['bakery'])
    await h.end('untold', [everyOrganizationSince(SINCE_UNKNOWN)])
    await h.end('other', ['florist'])
    await h.erase('bakery', { skipping: true })
    await h.underWay('unreadHers', { from: 'bakery' })
    await h.run(
      sql`UPDATE ${h.table('automation_runs')} SET status = 'failed' WHERE id IN ('unread', 'unreadHers')`
    )
    await h.sweep()
    expect((await h.look('named')).kept).toBe(0)
    expect((await h.look('untold')).kept).toBe(0)
    expect((await h.look('other')).kept).toBe(3)
    expect((await h.look('unread')).kept).toBe(2)
    expect((await h.look('unreadHers')).kept).toBe(0)
  })
}
