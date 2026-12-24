/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isRetryableComputerFailure } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { ActionOutcome } from '../shared'
import type { ComputerFailure } from '@/application/ports/services/computer-host'

/** The name of a call an agent or a script made, not a step of the run. */
const CALLED_STEP = /^(?:agent|inline):/

/**
 * The outcome of a `computer` step: its output when it acted, or the failure
 * the host answered, its message (which starts with the code) as the step's
 * error. Whether the step's own `retry` runs it again follows the code: a
 * desktop app that did not answer and a rate limit are worth another try, a
 * switch, a capability, a permission or a cap are not.
 *
 * A failure of the run's own step is also written to the engine's log, its
 * message (which names no path and starts with its code) beside the automation
 * and the step, so the person reads why in the desktop app's log as well as in
 * the run. A call an agent or a script made (`agent:`, `inline:`) is answered
 * to its caller, which reports it.
 */
export const computerOutcome = <A extends Record<string, unknown>, R = never>(
  operation: Effect.Effect<A, ComputerFailure, R>,
  where: { readonly automation: string; readonly step: string }
): Effect.Effect<ActionOutcome, never, R> =>
  operation.pipe(
    Effect.map((output): ActionOutcome => ({ status: 'success', output })),
    Effect.tapError((failure) =>
      Effect.sync(() => {
        if (CALLED_STEP.test(where.step)) return
        logWarning(
          `[computer] ${failure.message} (automation "${where.automation}", step "${where.step}")`
        )
      })
    ),
    Effect.catchTag('ComputerFailure', (failure) =>
      Effect.succeed<ActionOutcome>({
        status: 'failure',
        error: failure.message,
        retryable: isRetryableComputerFailure(failure.code),
      })
    ),
    Effect.withSpan('automations.computer-outcome')
  )
