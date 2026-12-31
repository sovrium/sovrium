/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the server does outside a request, as metric instruments beside the
 * ones `metrics.ts` declares, in the same process-wide registry
 * (`docs/architecture/patterns/measuring-work-outside-a-request.md`):
 *
 * | Instrument | Kind | Unit | Labels |
 * | --- | --- | --- | --- |
 * | `background.work.count` | counter | units | `kind` |
 * | `background.work.db.statements` | histogram | statements | `kind`: those of the unit outside its runs |
 * | `background.work.db.transactions` | histogram | transactions | `kind`: those of the unit outside its runs |
 * | `automation.run.db.rows` | histogram | rows | `automation` |
 * | `automation.runs.db.statements` | counter | statements | `status` |
 * | `automation.runs.db.rows` | counter | rows | `status` |
 * | `automation.runs.active`, `.queued`, `.active.peak` | gauge | runs | none |
 * | `automation.runs.active.by_name`, `.queued.by_name` | gauge | runs | `automation` |
 * | `automation.background.in_flight` | gauge | units | none |
 * | `db.write.waiting` | gauge | writes | none (PostgreSQL only) |
 * | `db.sqlite.gate.waiting`, `.peak` | gauge | statements | none (SQLite only) |
 * | `automation.code_step.workers`, `.peak` | gauge | workers | none |
 *
 * Every label is bounded: a kind from a closed list, a terminal status, an
 * automation name from the config. Never a run id, a record id or a payload.
 * The counters and histograms are written where the work ends; the gauges at
 * each scrape (`recordAutomationWorkFigures`), from integers kept where the
 * work already passes. Nothing samples on its own.
 */

import { Effect, Metric } from 'effect'
import type { BackgroundWorkKind } from '@/application/ports/services/automation-fiber-bridge'

/** Statement and transaction counts of one unit of work: a handful, at times hundreds. */
const COUNT_BOUNDARIES = [0, 1, 2, 3, 5, 10, 20, 50, 100, 200, 500] as const

/** Rows one run's reads returned: one, a page, a whole table. */
const ROW_BOUNDARIES = [0, 1, 2, 5, 10, 50, 100, 500, 1000, 5000, 10_000, 100_000] as const

const backgroundWorkCount = Metric.counter('background.work.count', {
  description: 'Units of work the server finished after its answer, by kind.',
  incremental: true,
}).pipe(Metric.withAttributes({ unit: '{unit}' }))

const backgroundWorkStatements = Metric.histogram('background.work.db.statements', {
  description:
    'Database statements of one unit of background work, by kind, those of its automation runs left out.',
  boundaries: COUNT_BOUNDARIES,
}).pipe(Metric.withAttributes({ unit: '{statement}' }))

const backgroundWorkTransactions = Metric.histogram('background.work.db.transactions', {
  description:
    'Database transactions of one unit of background work, by kind, those of its automation runs left out.',
  boundaries: COUNT_BOUNDARIES,
}).pipe(Metric.withAttributes({ unit: '{transaction}' }))

/**
 * Record ONE unit of background work that ended: count it, and observe what it
 * cost the database outside its runs, tagged `{ kind }`.
 */
export const recordBackgroundWork = (
  kind: BackgroundWorkKind,
  cost: { readonly statements: number; readonly transactions: number }
): Effect.Effect<void> => {
  const attributes = { kind }
  return Effect.all(
    [
      Metric.update(backgroundWorkCount.pipe(Metric.withAttributes(attributes)), 1),
      Metric.update(
        backgroundWorkStatements.pipe(Metric.withAttributes(attributes)),
        cost.statements
      ),
      Metric.update(
        backgroundWorkTransactions.pipe(Metric.withAttributes(attributes)),
        cost.transactions
      ),
    ],
    { discard: true }
  )
}

const automationRunDbRows = Metric.histogram('automation.run.db.rows', {
  description: 'Rows the raw reads of one automation run returned.',
  boundaries: ROW_BOUNDARIES,
}).pipe(Metric.withAttributes({ unit: '{row}' }))

const automationRunsDbStatements = Metric.counter('automation.runs.db.statements', {
  description: 'Database statements of the automation runs ended, by terminal status.',
  incremental: true,
}).pipe(Metric.withAttributes({ unit: '{statement}' }))

const automationRunsDbRows = Metric.counter('automation.runs.db.rows', {
  description: 'Rows the raw reads of the automation runs ended returned, by terminal status.',
  incremental: true,
}).pipe(Metric.withAttributes({ unit: '{row}' }))

/**
 * Record ONE ended run's rows (tagged `{ automation }`) and add its OWN
 * statements and rows to the counters of its terminal status (tagged
 * `{ status }` only: a status label on the per-automation histograms would
 * multiply their series). Its own part leaves out a run it called and waited
 * for, which adds its own: the counters never count a statement twice.
 */
export const recordRunCostByStatus = (
  automation: string,
  status: string,
  cost: {
    readonly rows: number
    readonly own: { readonly statements: number; readonly rows: number }
  }
): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(automationRunDbRows.pipe(Metric.withAttributes({ automation })), cost.rows),
      Metric.update(
        automationRunsDbStatements.pipe(Metric.withAttributes({ status })),
        cost.own.statements
      ),
      Metric.update(automationRunsDbRows.pipe(Metric.withAttributes({ status })), cost.own.rows),
    ],
    { discard: true }
  )

const gauge = (name: string, description: string, unit: string) =>
  Metric.gauge(name, { description }).pipe(Metric.withAttributes({ unit }))

const runsActive = gauge('automation.runs.active', 'Automation runs working now.', '{run}')
const runsQueued = gauge(
  'automation.runs.queued',
  'Automation runs waiting for a free place under their concurrency limit.',
  '{run}'
)
const runsActivePeak = gauge(
  'automation.runs.active.peak',
  'The most automation runs working at once since the server started.',
  '{run}'
)
const runsActiveByName = gauge(
  'automation.runs.active.by_name',
  'Runs of one automation working now.',
  '{run}'
)
const runsQueuedByName = gauge(
  'automation.runs.queued.by_name',
  'Runs of one automation waiting for a free place now.',
  '{run}'
)
const backgroundInFlight = gauge(
  'automation.background.in_flight',
  'Work the server is finishing after its answer, such as a record event’s automations.',
  '{unit}'
)
const writeWaiting = gauge(
  'db.write.waiting',
  'PostgreSQL: writes waiting until the other servers have heard this one.',
  '{write}'
)
const sqliteGateWaiting = gauge(
  'db.sqlite.gate.waiting',
  'SQLite: statements waiting for the database while a write holds it.',
  '{statement}'
)
const sqliteGateWaitingPeak = gauge(
  'db.sqlite.gate.waiting.peak',
  'SQLite: the most statements waiting for the database at once since the server started.',
  '{statement}'
)
const codeStepWorkers = gauge(
  'automation.code_step.workers',
  'Code steps running now, each on its own worker.',
  '{worker}'
)
const codeStepWorkersPeak = gauge(
  'automation.code_step.workers.peak',
  'The most code steps running at once since the server started.',
  '{worker}'
)

/** One automation's runs working and waiting now. */
export interface AutomationSlotFigures {
  readonly automation: string
  readonly active: number
  readonly queued: number
}

/** The figures a scrape records: each one a count kept where the work passes. */
export interface AutomationWorkFigures {
  /** Every automation admitted since the server started, zero included. */
  readonly byName: readonly AutomationSlotFigures[]
  readonly activePeak: number
  readonly backgroundInFlight: number
  readonly codeStepWorkers: { readonly live: number; readonly peak: number }
  /** PostgreSQL: writes waiting for the server's word; absent on SQLite. */
  readonly writeWaiting?: number
  /** SQLite: the connection gate's waiters; absent on PostgreSQL. */
  readonly sqliteGate?: { readonly waiting: number; readonly peak: number }
}

const sum = (values: readonly number[]): number => values.reduce((total, n) => total + n, 0)

/** The code-step workers of this process: live now, and the most at once (process-wide, as workers are). */
const workers = { live: 0, peak: 0 }

/**
 * Run `step`, the life of one code-step worker, counted among the live
 * workers from its start to its end, however it ends.
 */
export const countedCodeStepWorker = <A, E, R>(
  step: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      workers.live += 1
      workers.peak = Math.max(workers.peak, workers.live)
    }),
    () => step,
    () =>
      Effect.sync(() => {
        workers.live -= 1
      })
  )

/** The code-step workers live now, and the most at once since the process started. */
export const codeStepWorkerFigures = (): { readonly live: number; readonly peak: number } => ({
  ...workers,
})

/**
 * Record the figures of one reading. Every per-name series is written at each
 * reading, zero included, so an automation whose last run ended reads zero
 * rather than the last value its gauge held.
 */
export const recordAutomationWorkFigures = (figures: AutomationWorkFigures): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(runsActive, sum(figures.byName.map((slot) => slot.active))),
      Metric.update(runsQueued, sum(figures.byName.map((slot) => slot.queued))),
      Metric.update(runsActivePeak, figures.activePeak),
      ...figures.byName.flatMap((slot) => [
        Metric.update(
          runsActiveByName.pipe(Metric.withAttributes({ automation: slot.automation })),
          slot.active
        ),
        Metric.update(
          runsQueuedByName.pipe(Metric.withAttributes({ automation: slot.automation })),
          slot.queued
        ),
      ]),
      Metric.update(backgroundInFlight, figures.backgroundInFlight),
      Metric.update(codeStepWorkers, figures.codeStepWorkers.live),
      Metric.update(codeStepWorkersPeak, figures.codeStepWorkers.peak),
      ...(figures.writeWaiting === undefined
        ? []
        : [Metric.update(writeWaiting, figures.writeWaiting)]),
      ...(figures.sqliteGate === undefined
        ? []
        : [
            Metric.update(sqliteGateWaiting, figures.sqliteGate.waiting),
            Metric.update(sqliteGateWaitingPeak, figures.sqliteGate.peak),
          ]),
    ],
    { discard: true }
  )
