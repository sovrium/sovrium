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
import { runOf, whereOf } from './computer-props'
import type { ActionHandler } from '../shared'

/**
 * `computer/status`: the power source, the battery level and whether the
 * machine is online, read by the engine when the step runs ([internal ref] D3).
 * Nothing samples the machine in the background. A figure the system does not
 * give is `unknown` or `null`, so a later filter step reads
 * `{{steps.<name>.power.source}}` without guessing.
 */
export const handleComputerStatus: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    return yield* computerOutcome(
      Effect.map(host.status(runOf(automation)), (status) => ({ ...status })),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-status', { attributes: actionAttributes(action) })
  )
