/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { withoutRunWriteFence } from '@/application/ports/contracts/run-write-fence'
import { withoutTriggerSecrets } from '@/application/ports/contracts/trigger-secrets'
import {
  AutomationFiberBridge,
  type BackgroundWorkKind,
} from '@/application/ports/services/automation-fiber-bridge'

/**
 * Run `program` in a background fiber the server tracks, and return at once;
 * `kind` names it in the counts of the work the server does after its answer.
 *
 * Tracking is what lets a stopping or reloading server wait for the work or
 * close it as stopped, instead of cutting it off mid-write or letting it
 * outlive the server. The fiber keeps the services of the program that
 * started it, except what belongs to the one write that started it: the
 * database secrets a records API write hands its triggers (work a write starts,
 * a record event's automations or a mail, acts for nobody on that request, so
 * its writes are handed none), and the fence of an automation run's journaled
 * write (`run-write-fence.ts`), which fences that write alone.
 *
 * A leaf on purpose: it imports nothing but ports, so the record write
 * orchestrations can use it without importing the automation run loop (which
 * imports them back through the record action handlers).
 */
export const startInTrackedBackground = <A, E, R>(
  kind: BackgroundWorkKind,
  program: Effect.Effect<A, E, R>
) =>
  AutomationFiberBridge.use((bridge) =>
    Effect.asVoid(
      Effect.forkDetach(
        bridge.trackBackground(kind, withoutRunWriteFence(withoutTriggerSecrets(program)))
      )
    )
  )
