/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerHost } from '@/application/ports/services/computer-host'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import type { ActionHandler } from '../shared'

/**
 * `computer/keepAwake`: keep the machine the engine runs on from sleeping
 * while this run works, from this step until the run ends ([internal ref] D3a).
 *
 * The step marks the run and takes its hold through the `ComputerHost` port;
 * the run loop releases it while the run waits, takes it again when it
 * resumes, and releases it at its end (`run/keep-awake-hold.ts`). A second
 * `keepAwake` step in the same run takes nothing more. Its output is
 * `{ heldUntil }`, the instant the operator's cap would release the hold.
 *
 * A run with no id (one no run row records) is held under its automation's
 * name, so it is still released when it ends.
 */
export const handleComputerKeepAwake: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const run = { runId: automation.runId ?? automation.name, automation: automation.name }
    return yield* computerOutcome(
      Effect.map(host.keepAwake.hold(run), ({ heldUntil }) => ({
        heldUntil: new Date(heldUntil).toISOString(),
      })),
      { automation: automation.name, step: String(action['name'] ?? '') }
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-keep-awake', {
      attributes: actionAttributes(action),
    })
  )
