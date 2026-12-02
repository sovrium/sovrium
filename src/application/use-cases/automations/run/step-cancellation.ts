/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import type { ActionOutcome } from '../action-handlers/shared'
import type { StepRequirements } from './step-requirements'

/** The outcome of a step a cancel stopped while it ran. */
const STOPPED_BY_CANCEL: ActionOutcome = { status: 'failure', error: 'Run cancelled' }

/**
 * The step, stopped the moment its run is cancelled: the step's fiber is
 * interrupted, which aborts an outbound request in flight and terminates a
 * code step's worker. Steps already completed are not undone.
 */
export const stoppedOnCancel = (
  runId: string | undefined,
  step: Effect.Effect<ActionOutcome, never, StepRequirements>
): Effect.Effect<ActionOutcome, never, StepRequirements> =>
  runId === undefined
    ? step
    : Effect.raceFirst(
        step,
        AutomationScheduler.use((scheduler) => scheduler.awaitCancellation(runId)).pipe(
          Effect.as(STOPPED_BY_CANCEL)
        )
      ).pipe(Effect.withSpan('automations.step.stopped-on-cancel'))
