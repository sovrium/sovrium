/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A journaled write and a stop that lands while it is on the wire: the write
 * settles, its entry is completed, and only then does the run stop, so the
 * undo that follows finds it and undoes it instead of leaving it orphaned.
 */

import { describe, expect, test } from 'bun:test'
import { Cause, Deferred, Effect, Exit, Fiber } from 'effect'
import { RunWriteFence } from '@/application/ports/contracts/run-write-fence'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { buildRunWriteJournal, RunWriteJournalRefusal } from './run-write-journal'
import { undoRunWrites } from './undo-run-writes'
import type {
  RunWriteEntry,
  RunWriteJournalMethods,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const undoing = (input: Parameters<typeof undoRunWrites>[0]) =>
  undoRunWrites(input).pipe(
    Effect.provideService(TableRepository, NO_FILES),
    withinReach(NEUTRAL_REACH)
  )

const APP = {
  name: 'corner-shop',
  tables: [{ id: 2, name: 'stock', fields: [{ id: 1, name: 'reserved', type: 'number' }] }],
} as unknown as App

/** One table in memory, and a journal store over it that undoes as the database does. */
const memoryStore = () => {
  const rows = new Map<string, Record<string, unknown>>([['1', { id: '1', reserved: 0 }]])
  const entries = new Map<string, RunWriteEntry>()
  const store = {
    readStoredRecord: (input: { readonly recordId: string }) =>
      Effect.sync(() => {
        const row = rows.get(input.recordId)
        return row === undefined ? undefined : { ...row }
      }),
    readCascadeChildren: () => Effect.succeed([]),
    appendRunWrite: (input: Omit<RunWriteEntry, 'id' | 'seq'>) =>
      Effect.sync(() => {
        const id = `e${String(entries.size + 1)}`
        entries.set(id, { ...input, id, seq: entries.size + 1 })
        return id
      }),
    completeRunWrite: (input: {
      readonly id: string
      readonly recordId: string
      readonly previous: string
    }) =>
      Effect.sync(() => {
        const entry = entries.get(input.id)
        if (entry !== undefined) entries.set(input.id, { ...entry, ...input })
      }),
    dropRunWrite: (id: string) => Effect.sync(() => void entries.delete(id)),
    runWriteTotals: () =>
      Effect.sync(() => ({ entries: entries.size, bytes: 0, lastSeq: entries.size })),
    listRunWrites: () => Effect.sync(() => [...entries.values()].toReversed()),
    clearRunWrites: () => Effect.sync(() => entries.clear()),
    undoRecordWrite: (input: {
      readonly entryId: string
      readonly recordId: string
      readonly before: Readonly<Record<string, unknown>>
    }) =>
      Effect.sync(() => {
        const row = rows.get(input.recordId)
        if (row !== undefined) rows.set(input.recordId, { ...row, ...input.before })
        entries.delete(input.entryId)
        return { outcome: 'undone' as const, changes: [] }
      }),
  } as unknown as RunWriteJournalMethods
  return { rows, entries, store }
}

const run = <A>(program: Effect.Effect<A, never, AutomationScheduler>): Promise<A> =>
  Effect.runPromise(program.pipe(Effect.provide(AutomationSchedulerLive)))

describe('a journaled write a stop catches on the wire', () => {
  test('settles before the run stops, and the undo that follows undoes it', async () => {
    const memory = memoryStore()
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const journal = buildRunWriteJournal(
          memory.store,
          'run-1',
          {},
          {
            tables: APP.tables,
            holdWrite: scheduler.holdWrite,
          }
        )
        const events: string[] = []
        const onTheWire = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void>()
        // The write's statement is sent, then answers only when the test says so.
        const write = Effect.gen(function* () {
          yield* Deferred.succeed(onTheWire, undefined)
          yield* Deferred.await(answer)
          memory.rows.set('1', { id: '1', reserved: 6 })
          events.push('write landed')
          return { id: '1' }
        })
        const target = { tableName: 'stock', recordId: '1', kind: 'update' as const }
        const step = yield* Effect.forkChild(journal.around(target, write, (row) => row.id))
        yield* Deferred.await(onTheWire)
        // The server stops the run while its write is on the wire.
        const stop = yield* Effect.forkChild(
          Effect.andThen(
            Fiber.interrupt(step),
            Effect.sync(() => events.push('run stopped'))
          )
        )
        yield* Effect.yieldNow
        yield* Deferred.succeed(answer, undefined)
        yield* Fiber.join(stop)
        // What the stop path does next: wait for writes in flight, then undo.
        yield* scheduler.writesSettled('run-1')
        const completed = [...memory.entries.values()].every((entry) =>
          entry.previous.includes('"after":{"reserved":6}')
        )
        const tally = yield* undoing({ store: memory.store, runId: 'run-1', app: APP })
        return { events, completed, tally, row: memory.rows.get('1') }
      })
    )
    expect(outcome.events).toEqual(['write landed', 'run stopped'])
    expect(outcome.completed).toBe(true)
    expect(outcome.tally.undone).toBe(1)
    expect(outcome.row).toEqual({ id: '1', reserved: 0 })
  })

  test('a write on a fiber the stop does not wait for is awaited before the undo', async () => {
    const memory = memoryStore()
    const order = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const journal = buildRunWriteJournal(
          memory.store,
          'run-2',
          {},
          {
            tables: APP.tables,
            holdWrite: scheduler.holdWrite,
          }
        )
        const events: string[] = []
        const onTheWire = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void>()
        const write = Effect.gen(function* () {
          yield* Deferred.succeed(onTheWire, undefined)
          yield* Deferred.await(answer)
          events.push('write landed')
          return { id: '1' }
        })
        const target = { tableName: 'stock', recordId: '1', kind: 'update' as const }
        // A code step's `context.actions`: its own fiber, never interrupted with the run.
        yield* Effect.forkDetach(journal.around(target, write, (row) => row.id))
        yield* Deferred.await(onTheWire)
        const undo = yield* Effect.forkChild(
          Effect.andThen(
            scheduler.writesSettled('run-2'),
            Effect.sync(() => events.push('undo starts'))
          )
        )
        yield* Effect.yieldNow
        yield* Deferred.succeed(answer, undefined)
        yield* Fiber.join(undo)
        return events
      })
    )
    expect(order).toEqual(['write landed', 'undo starts'])
  })
})

describe('a journaled write whose record is purged before it is read again', () => {
  test('keeps its entry: the record it names, and none of its values', async () => {
    const memory = memoryStore()
    const journal = buildRunWriteJournal(memory.store, 'run-4', {}, { tables: APP.tables })
    const filesLetGo = [
      {
        ...{ key: 'plan.pdf', bucket: 'files' },
        right: { asks: 'nobody', because: 'unattended-run' },
      } as const,
    ]
    const purged = Effect.sync(() => {
      memory.rows.delete('1')
      return { id: '1' }
    })
    await Effect.runPromise(
      journal.around(
        { tableName: 'stock', recordId: '1', kind: 'update', filesLetGo },
        purged,
        (row) => row.id
      )
    )
    const [entry] = [...memory.entries.values()]
    expect(entry).toMatchObject({ tableName: 'stock', recordId: '1' })
    expect(JSON.parse(entry?.previous ?? '')).toEqual({ before: {}, after: {}, filesLetGo })
  })
})

/**
 * A write that behaves as its transaction does: made when the fence in scope
 * names `owner`, otherwise refused, telling the fence and failing as the road
 * fails. `seen` records the fence each attempt was handed.
 */
const ownedOnlyBy = (owner: string, memory: ReturnType<typeof memoryStore>) => {
  const seen: (string | undefined)[] = []
  const write = Effect.gen(function* () {
    const fence = yield* RunWriteFence
    seen.push(fence?.owner)
    if (fence !== undefined && fence.owner !== owner) {
      fence.noteLost()
      return yield* Effect.fail('rolled back' as const)
    }
    memory.rows.set('1', { id: '1', reserved: 6 })
    return { id: '1' }
  })
  return { write, seen }
}

const FENCED_TARGET = { tableName: 'stock', recordId: '1', kind: 'update' as const }

/** The journal of `run-3` for the runtime `owner`, its stops noted in `stopped`. */
const journalOf = (memory: ReturnType<typeof memoryStore>, owner: string, stopped: string[]) =>
  buildRunWriteJournal(
    memory.store,
    'run-3',
    {},
    {
      tables: APP.tables,
      owner,
      stopRun: (runId) => Effect.sync(() => stopped.push(runId)),
    }
  )

describe('the fence of a journaled write, with two runtimes', () => {
  const target = FENCED_TARGET

  test("hands the write its run and the runtime's name, and the owner's write is made", async () => {
    const memory = memoryStore()
    const stopped: string[] = []
    const { write, seen } = ownedOnlyBy('runtime-a', memory)
    const exit = await Effect.runPromiseExit(
      journalOf(memory, 'runtime-a', stopped).around(target, write, (row) => row.id)
    )

    expect(Exit.isSuccess(exit)).toBe(true)
    expect(seen).toEqual(['runtime-a'])
    expect(memory.rows.get('1')).toEqual({ id: '1', reserved: 6 })
    expect(memory.entries.size).toBe(1)
    expect(stopped).toEqual([])
  })

  test('a runtime that lost the run writes nothing, drops its entry, stops the run and is refused', async () => {
    const memory = memoryStore()
    const stopped: string[] = []
    const { write } = ownedOnlyBy('runtime-a', memory)
    const exit = await Effect.runPromiseExit(
      journalOf(memory, 'runtime-b', stopped).around(target, write, (row) => row.id)
    )

    expect(Exit.isFailure(exit)).toBe(true)
    const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
    expect(failure).toBeInstanceOf(RunWriteJournalRefusal)
    expect((failure as RunWriteJournalRefusal).message).toContain('closed elsewhere')
    expect(memory.rows.get('1')).toEqual({ id: '1', reserved: 0 })
    expect(memory.entries.size).toBe(0)
    expect(stopped).toEqual(['run-3'])
  })

  test("any other failure stays the write's own, and stops nothing", async () => {
    const memory = memoryStore()
    const stopped: string[] = []
    const exit = await Effect.runPromiseExit(
      journalOf(memory, 'runtime-a', stopped).around(
        target,
        Effect.fail('constraint' as const),
        () => undefined
      )
    )

    expect(Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined).toBe('constraint')
    expect(stopped).toEqual([])
  })

  test('a journal without a runtime name fences nothing', async () => {
    const memory = memoryStore()
    const { write, seen } = ownedOnlyBy('runtime-a', memory)
    const journal = buildRunWriteJournal(memory.store, 'run-4', {}, { tables: APP.tables })
    await Effect.runPromise(journal.around(target, write, (row) => row.id))

    expect(seen).toEqual([undefined])
  })
})
