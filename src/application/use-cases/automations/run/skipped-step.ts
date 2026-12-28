/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The records of the actions a run does not execute. */

import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import { readActionIdentity } from './action-identity'
import { passedOverOf } from './replaced-in-record'
import type { ExecutedStep, RunAccumulator } from './types'

/**
 * Build a `'skipped'` step record for an action that was never executed
 * because a previous step propagated a failure. Records the action's
 * identifying metadata (name/type/operator) but omits `props`/`output`/`error`
 * — the action never ran, so there is nothing to surface. Used by the
 * post-failure short-circuit in the run loop so callers can see every
 * action's terminal state, not just those that executed.
 *
 * "when action N fails actions before N show
 * completed and actions after N show skipped".
 */
const buildSkippedStep = (rawAction: Readonly<Record<string, unknown>>): ExecutedStep => ({
  ...readActionIdentity(rawAction),
  status: 'skipped',
})

/**
 * Append a `'skipped'` step record without executing the action. The run
 * accumulator's runStatus / actions map / lastOutput remain unchanged —
 * skipped steps contribute nothing to the run's data flow, they're recorded
 * purely for observability.
 */
export const appendSkippedStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>
): RunAccumulator => ({
  ...acc,
  steps: [...acc.steps, buildSkippedStep(rawAction)],
})

/**
 * {@link appendSkippedStep} for a step a replay passes over: its row also keeps
 * what the step left the replay, which a replay of that replay reads in turn.
 */
export const appendPassedOverStep = (
  acc: RunAccumulator,
  rawAction: Readonly<Record<string, unknown>>
): RunAccumulator => {
  const names = flattenActions([rawAction]).map((action) => String(action['name'] ?? ''))
  const step = { ...buildSkippedStep(rawAction), ...passedOverOf(names, acc.actions) }
  return { ...acc, steps: [...acc.steps, step] }
}
