/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { rollBackClosedRuns, settleOwedUndos } from './settle-write-journal'
import type { RunWriteEntry } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const APP = {
  name: 'corner-shop',
  tables: [{ id: 2, name: 'stock', fields: [{ id: 1, name: 'reserved', type: 'number' }] }],
  automations: [
    { name: 'restock', triggers: [{ type: 'manual' }], onFailure: 'rollback', actions: [] },
    { name: 'reprice', triggers: [{ type: 'manual' }], onFailure: 'keep', actions: [] },
  ],
} as unknown as App

const entryOf = (runId: string): RunWriteEntry => ({
  id: `entry-of-${runId}`,
  seq: 1,
  tableName: 'stock',
  recordId: runId === 'run-a' ? '1' : '2',
  kind: 'update',
  previous: JSON.stringify({ before: { reserved: 0 }, after: { reserved: 6 } }),
})

/** A store whose journal of `broken` throws (an engine bug), the others undone normally. */
const storeWith = (broken: string) => {
  const undone: string[] = []
  const cleared: string[] = []
  const store = {
    listRunWrites: (range: { readonly runId: string }) =>
      range.runId === broken
        ? Effect.die(new TypeError('journal entry of an unexpected shape'))
        : Effect.succeed([entryOf(range.runId)]),
    undoRecordWrite: (input: { readonly recordId: string }) =>
      Effect.sync(() => {
        undone.push(input.recordId)
        return { outcome: 'undone' as const, changes: [] }
      }),
    clearRunWrites: (range: { readonly runId: string }) =>
      Effect.sync(() => void cleared.push(range.runId)),
  } as unknown as AutomationRunRepository['Service']
  return { store, undone, cleared }
}

describe('rollBackClosedRuns', () => {
  test('a defect in one run’s journal is contained: the others are still settled, and it is answered', async () => {
    const { store, undone, cleared } = storeWith('run-a')
    const unsettled = await Effect.runPromise(
      rollBackClosedRuns(APP, [
        { id: 'run-a', automationName: 'restock' },
        { id: 'run-b', automationName: 'restock' },
      ]).pipe(
        Effect.provideService(AutomationRunRepository, store),
        Effect.provideService(TableRepository, NO_FILES)
      )
    )
    expect(unsettled).toEqual(['run-a'])
    // The run after the broken one is still undone and its journal cleared.
    expect(undone).toEqual(['2'])
    expect(cleared).toEqual(['run-b'])
  })

  test('every journal settled: nothing is answered', async () => {
    const { store } = storeWith('none')
    const unsettled = await Effect.runPromise(
      rollBackClosedRuns(APP, [{ id: 'run-b', automationName: 'restock' }]).pipe(
        Effect.provideService(AutomationRunRepository, store),
        Effect.provideService(TableRepository, NO_FILES)
      )
    )
    expect(unsettled).toEqual([])
  })
})

/** A store owing the undo of `runs`, and the sweep over it. */
const owing = (
  runs: ReadonlyArray<{ id: string; automationName: string; status: string }>,
  options: Parameters<typeof settleOwedUndos>[1] = {}
) => {
  const fixture = storeWith('none')
  const asked: Array<Date | undefined> = []
  const store = {
    ...fixture.store,
    endedRunsOwingUndo: (input?: { readonly closedBefore?: Date | undefined }) => {
      asked.push(input?.closedBefore)
      return Effect.succeed(runs)
    },
  }
  return {
    ...fixture,
    asked,
    run: settleOwedUndos(APP, options).pipe(
      Effect.provideService(AutomationRunRepository, store),
      Effect.provideService(TableRepository, NO_FILES)
    ),
  }
}

describe('settleOwedUndos', () => {
  test('a run ended on a failure has its writes undone; one that succeeded or now keeps them only forgets', async () => {
    const { run, undone, cleared } = owing([
      { id: 'run-a', automationName: 'restock', status: 'failed' },
      { id: 'run-b', automationName: 'restock', status: 'completed' },
      { id: 'run-c', automationName: 'reprice', status: 'timed-out' },
    ])
    const settled = await Effect.runPromise(run)
    expect(settled).toEqual(['run-a', 'run-b', 'run-c'])
    // Only run-a's record (`1`) is changed back; every journal is gone.
    expect(undone).toEqual(['1'])
    expect([...cleared].toSorted()).toEqual(['run-a', 'run-b', 'run-c'])
  })

  test('nothing owed: one read, nothing undone', async () => {
    const { run, undone, cleared } = owing([])
    expect(await Effect.runPromise(run)).toEqual([])
    expect(undone).toEqual([])
    expect(cleared).toEqual([])
  })

  test('the boot asks for every ended run; a periodic sweep spares the runs its peers just closed', async () => {
    const boot = owing([])
    await Effect.runPromise(boot.run)
    expect(boot.asked).toEqual([undefined])

    const tick = owing([], { sparingRunsClosedWithinMs: 60_000 })
    const before = Date.now()
    await Effect.runPromise(tick.run)
    const closedBefore = tick.asked[0]?.getTime() ?? Number.NaN
    expect(closedBefore).toBeLessThanOrEqual(Date.now() - 60_000)
    expect(closedBefore).toBeGreaterThanOrEqual(before - 60_000)
  })
})
