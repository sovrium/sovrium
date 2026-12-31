/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Metric } from 'effect'
import {
  codeStepWorkerFigures,
  countedCodeStepWorker,
  recordAutomationWorkFigures,
  recordBackgroundWork,
  recordRunCostByStatus,
} from './automation-work-metrics'

/** The snapshots `effect` leaves in a registry of its own. */
const snapshotsOf = (effect: Effect.Effect<void>) =>
  Effect.runPromise(
    Effect.provideService(Effect.andThen(effect, Metric.snapshot), Metric.MetricRegistry, new Map())
  )

/** The value one gauge series holds, by name and label. */
const gaugeValue = (
  snapshots: readonly Metric.Metric.Snapshot[],
  id: string,
  attributes: Readonly<Record<string, string>> = {}
): unknown =>
  snapshots.find(
    (snapshot) =>
      snapshot.id === id &&
      Object.entries(attributes).every(([key, value]) => snapshot.attributes?.[key] === value)
  )?.state

describe('recordBackgroundWork', () => {
  test('counts the unit under its kind and observes its statements', async () => {
    const snapshots = await snapshotsOf(
      recordBackgroundWork('record-event', { statements: 4, transactions: 1 })
    )
    const count = snapshots.find((snapshot) => snapshot.id === 'background.work.count')
    expect(count?.attributes?.['kind']).toBe('record-event')
    expect(count?.state).toMatchObject({ count: 1 })
    const statements = snapshots.find((snapshot) => snapshot.id === 'background.work.db.statements')
    expect(statements?.state).toMatchObject({ count: 1, sum: 4 })
  })
})

describe('recordRunCostByStatus', () => {
  test('adds a run to its status counters and its rows to the automation histogram', async () => {
    const snapshots = await snapshotsOf(
      Effect.all(
        [
          recordRunCostByStatus('escalate', 'skipped', {
            rows: 0,
            own: { statements: 2, rows: 0 },
          }),
          // A run that called another: its own part only reaches the status counters.
          recordRunCostByStatus('note', 'success', { rows: 9, own: { statements: 3, rows: 5 } }),
        ],
        { discard: true }
      )
    )
    expect(gaugeValue(snapshots, 'automation.runs.db.statements', { status: 'skipped' })).toEqual({
      count: 2,
      incremental: true,
    })
    expect(gaugeValue(snapshots, 'automation.runs.db.rows', { status: 'success' })).toMatchObject({
      count: 5,
    })
    expect(gaugeValue(snapshots, 'automation.run.db.rows', { automation: 'note' })).toMatchObject({
      count: 1,
      sum: 9,
    })
  })
})

describe('recordAutomationWorkFigures', () => {
  test('writes every known automation, zero included, and leaves out what the engine lacks', async () => {
    const snapshots = await snapshotsOf(
      recordAutomationWorkFigures({
        byName: [
          { automation: 'stamp-parcel', active: 2, queued: 1 },
          { automation: 'notify-carrier', active: 0, queued: 0 },
        ],
        activePeak: 3,
        backgroundInFlight: 1,
        codeStepWorkers: { live: 2, peak: 2 },
        sqliteGate: { waiting: 0, peak: 4 },
      })
    )
    expect(gaugeValue(snapshots, 'automation.runs.active')).toMatchObject({ value: 2 })
    expect(gaugeValue(snapshots, 'automation.runs.queued')).toMatchObject({ value: 1 })
    expect(gaugeValue(snapshots, 'automation.runs.active.peak')).toMatchObject({ value: 3 })
    expect(
      gaugeValue(snapshots, 'automation.runs.active.by_name', { automation: 'notify-carrier' })
    ).toMatchObject({ value: 0 })
    expect(gaugeValue(snapshots, 'db.sqlite.gate.waiting.peak')).toMatchObject({ value: 4 })
    // SQLite: no PostgreSQL presence, so no write-waiting series at all.
    expect(snapshots.some((snapshot) => snapshot.id === 'db.write.waiting')).toBe(false)
  })
})

describe('countedCodeStepWorker', () => {
  test('counts a worker while it lives, failure included, and keeps the peak', async () => {
    const before = codeStepWorkerFigures()
    const during = await Effect.runPromise(
      countedCodeStepWorker(Effect.sync(() => codeStepWorkerFigures()))
    )
    const exit = await Effect.runPromiseExit(countedCodeStepWorker(Effect.fail('step failed')))
    const after = codeStepWorkerFigures()
    expect(during.live).toBe(before.live + 1)
    expect(exit._tag).toBe('Failure')
    expect(after.live).toBe(before.live)
    expect(after.peak).toBeGreaterThanOrEqual(1)
  })
})
