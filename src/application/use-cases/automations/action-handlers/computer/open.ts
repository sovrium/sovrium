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
import { propsOf, sourceOf, textProp, whereOf } from './computer-props'
import type { ActionHandler } from '../shared'

/**
 * `computer/open`: open an address or a document of a granted folder on the
 * person's screen, through the desktop app ([internal ref] D3, D6). The engine checks
 * the target before asking: a refused one never reaches the desktop app.
 */
export const handleComputerOpen: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const url = textProp(props, 'url')
    const opened = host.open(url === '' ? sourceOf(props) : { url })
    return yield* computerOutcome(Effect.as(opened, { opened: true }), whereOf(action, automation))
  }).pipe(
    Effect.withSpan('automations.handle-computer-open', { attributes: actionAttributes(action) })
  )
