/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which actions a replay runs again, and what it hands them: decided from the
 * stored steps of the run it replays and the current configuration, no I/O.
 */

import { outputsOfRows, toleratedInRows } from './resume-plan'
import type { PersistedStep } from '@/application/ports/repositories/automations/automation-run-repository'

type ReplayedAction = { readonly name?: unknown; readonly operator?: unknown }

/** Where a replay of a run picks up, read from the run's stored steps. */
interface ReplayPlan {
  /** The actions recorded `'skipped'` without running: the ones before the resume point. */
  readonly skipActionNames: ReadonlySet<string>
  /** What those actions produced in the replayed run, so later steps read the same values. */
  readonly seedOutputs: Readonly<Record<string, Record<string, unknown>>>
  /** Failures `continueOnError` let those actions go past: the replay still owes them. */
  readonly priorTolerated: number
}

/** Where a replay picks up: its first action's position, and how many rows settled before it. */
interface ResumePoint {
  readonly position: number
  readonly settled: number
}

/**
 * The stored row a replay resumes at: the first step the run recorded
 * `'failed'`. A run that timed out records the step it interrupted, and every
 * one after it, `'skipped'`: it resumes at the first of those trailing rows.
 *
 * Any other run has no such row, on purpose. A filter that stopped the
 * run, an approval it waits on or was refused, an early `return`: each leaves
 * the actions after it unrecorded or unrun ON PURPOSE, and a replay that ran
 * them would execute what the filter or the approval guards. Such a run
 * replays no step.
 */
const resumeRowOf = (steps: readonly PersistedStep[], runStatus: string): number | undefined => {
  const failed = steps.findIndex((row) => row.status === 'failed')
  if (failed !== -1) return failed
  if (runStatus !== 'timed-out') return undefined
  const cut = steps.findLastIndex((row) => row.status !== 'skipped') + 1
  return cut < steps.length ? cut : undefined
}

/**
 * The resume point of a run closed on an internal error: the step it was in,
 * which no row records, so the action after the last row. A jump back
 * (`flow/goto`) is made again, since what follows it depends on where it went.
 * `undefined` when every action had settled, or the last one is no longer
 * declared: the rows then say where it stopped, as for any other run.
 */
const pointInside = (
  actions: readonly ReplayedAction[],
  steps: readonly PersistedStep[]
): ResumePoint | undefined => {
  const last = steps.at(-1)
  if (last === undefined) return { position: 0, settled: 0 }
  const position = actions.findIndex(({ name }) => name === last.actionName)
  if (position === -1) return undefined
  if (actions[position]?.operator === 'goto') return { position, settled: steps.length - 1 }
  return position + 1 < actions.length
    ? { position: position + 1, settled: steps.length }
    : undefined
}

/** The resume point of a run whose rows say where it stopped ({@link resumeRowOf}). */
const pointAtRow = (
  actions: readonly ReplayedAction[],
  steps: readonly PersistedStep[],
  status: string
): ResumePoint | undefined => {
  const settled = resumeRowOf(steps, status)
  if (settled === undefined) return undefined
  const position = actions.findIndex(({ name }) => name === steps[settled]?.actionName)
  return position === -1 ? undefined : { position, settled }
}

/** A run of an automation with `onFailure: rollback` that ended so: its writes were undone. */
export const wasRolledBack = (
  automation: { readonly onFailure?: string },
  status: string
): boolean =>
  automation.onFailure === 'rollback' &&
  (status === 'failed' || status === 'timed-out' || status === 'exhausted')

/**
 * Plan a replay: the actions before the resume point are recorded `'skipped'`
 * and do not run again (their side effects fire once), their stored outputs
 * are handed to the replay, and the step that failed runs again with every
 * one after it. A run with no resume point, or one whose resume step the
 * current configuration no longer declares, skips every action.
 */
export const planReplay = (
  actions: readonly ReplayedAction[],
  steps: readonly PersistedStep[],
  run: {
    readonly status: string
    readonly rolledBack: boolean
    /** Closed on an internal error, its settled steps kept: it stopped inside the next one. */
    readonly stoppedInside: boolean
  }
): ReplayPlan => {
  const inside = run.stoppedInside ? pointInside(actions, steps) : undefined
  // The writes of the steps it would skip were undone: every step runs again.
  if (run.rolledBack && (inside ?? resumeRowOf(steps, run.status)) !== undefined) {
    return { skipActionNames: new Set(), seedOutputs: {}, priorTolerated: 0 }
  }
  const point = inside ?? pointAtRow(actions, steps, run.status)
  const before = steps.slice(0, point?.settled ?? 0)
  return {
    skipActionNames: new Set(
      actions
        .slice(0, point?.position)
        .map(({ name }) => String(name ?? ''))
        .filter((name) => name !== '')
    ),
    seedOutputs: outputsOfRows(before),
    priorTolerated: toleratedInRows(before),
  }
}
