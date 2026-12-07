/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The body of one run in `GET /api/automations/runs`, beside the run as the
 * reach judgement reads it (`run-step-output-reach.ts`).
 */

import { judgedRunOf } from '@/application/use-cases/automations/judged-run'
import { withHandedValuesMasked } from '@/application/use-cases/automations/run/handed-values'
import { withWriteOnlyValuesMasked } from '@/application/use-cases/automations/run/write-only-values'
import { redactRunTriggerData } from '@/domain/models/app/automations/trigger/webhook-credential-headers-service'
import {
  runTriggerOf,
  triggerNameFilterOf as runTriggerNameFilterOf,
  type RunTrigger,
  type TriggerNameFilter,
} from '@/domain/models/app/automations/trigger-entries-service'
import type {
  PersistedRun,
  PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * A run's trigger, type and name: the name it recorded, its type read from the
 * automation's entry of that name (see `runTriggerOf`). The run row outlives
 * its automation, which may have left the config since.
 */
export const runTriggerFields = (app: App, run: PersistedRun): RunTrigger =>
  runTriggerOf(
    app.automations?.find((a) => a.name === run.automationName),
    run.triggerName
  )

/**
 * A run's `triggerData` as a read returns it: credential headers hidden
 * (`redactRunTriggerData`), and every write-only value it carries masked — a
 * form's answer or a webhook's body bound for a write-only field, and a value
 * an in-process start handed it (`handed-values.ts`).
 */
export const runTriggerDataOf = (app: App, run: PersistedRun): unknown =>
  withHandedValuesMasked(
    run,
    withWriteOnlyValuesMasked(
      app,
      redactRunTriggerData(
        run.triggerData,
        app.automations?.find((a) => a.name === run.automationName)
      )
    )
  )

/** The `?triggerName=` filter of the public history (see the domain's `triggerNameFilterOf`). */
export const triggerNameFilterOf = (
  app: App,
  automationName: string | undefined,
  triggerName: string
): TriggerNameFilter => runTriggerNameFilterOf(app.automations, automationName, triggerName)

/**
 * The mark of a run received mail started, or a run of its chain: `origin`
 * with the root run's id (the run's own on the root). None on any other run.
 */
export const runOriginOf = (
  run: PersistedRun
): { readonly origin?: { readonly kind: 'mail'; readonly rootRunId: string } } =>
  run.origin === 'mail' ? { origin: { kind: 'mail', rootRunId: run.rootRunId ?? run.id } } : {}

/**
 * Compute the attempt count for a run from its step rows. When a step has
 * an `attempts: [...]` array on its `output` (populated by
 * `dispatchWithRetry` — an automation retry spec), the run's attempt count
 * is the length of the largest such array across all steps. Falls back to
 * 1 when no step carried attempt history (the common no-retry path).
 */
const computeAttemptCount = (steps: ReadonlyArray<{ readonly output?: unknown }>): number => {
  const counts = steps
    .map(({ output }) => {
      if (output === null || output === undefined || typeof output !== 'object') return 0
      const { attempts } = output as { attempts?: unknown }
      return Array.isArray(attempts) ? attempts.length : 0
    })
    .filter((n) => n > 0)
  return counts.length === 0 ? 1 : Math.max(...counts)
}

/**
 * Map a `PersistedRun` row to the public `Run` shape (Zod `runSchema`).
 * Pulled out so the list/filter handler stays under the complexity cap.
 *
 * `attempt` defaults to 1 when no per-step attempt history is supplied.
 * Callers with access to the step rows (the list handler) pass them via
 * the `steps` parameter to surface the real retry count.
 */
const persistedRunToApi = (app: App, run: PersistedRun, steps?: ReadonlyArray<PersistedStep>) => ({
  id: run.id,
  automationName: run.automationName,
  status: run.status,
  ...runTriggerFields(app, run),
  ...runOriginOf(run),
  triggerData: runTriggerDataOf(app, run),
  startedAt: run.startedAt,
  completedAt: run.completedAt,
  durationMs: run.durationMs,
  attempt: steps !== undefined ? computeAttemptCount(steps) : 1,
  error: run.error,
  valuesErasedAt: run.valuesErasedAt,
  resumeAt: run.resumeAt,
  ...(run.occurrences === undefined ? {} : { occurrences: run.occurrences }),
})

/** Each listed run: its access, its body, and the run as the judgement reads it. */
export const listedRuns = (
  app: App,
  runs: readonly PersistedRun[],
  stepsPerRun: ReadonlyArray<readonly PersistedStep[]>
) =>
  runs.map(
    (run, i) =>
      [
        run,
        persistedRunToApi(app, run, stepsPerRun[i]),
        judgedRunOf(run, stepsPerRun[i] ?? []),
      ] as const
  )

/** The page size a request answers with when the `pageSize` it sent names none. */
export const DEFAULT_RUNS_PAGE_SIZE = 50

/**
 * A page number or size off the query: a finite number of at least 1, or
 * `fallback`. `pagination` promises finite numbers, so `abc`, `0` and `Infinity`
 * read as if the parameter asked for the default.
 */
export const readPageParam = (raw: string | undefined, fallback: number): number | undefined => {
  if (raw === undefined) return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback
}

/** The `GET /api/automations/runs` query parameters, numbers parsed. */
export const readListRunsQuery = (c: Context) => {
  return {
    automationName: c.req.query('automationName'),
    status: c.req.query('status'),
    triggerName: c.req.query('triggerName'),
    page: readPageParam(c.req.query('page'), 1),
    pageSize: readPageParam(c.req.query('pageSize'), DEFAULT_RUNS_PAGE_SIZE),
  }
}
