/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerHost } from '@/application/ports/services/computer-host'
import { computerNotifyArgs } from '@/domain/models/app/automations/actions/computer/computer-notify-service'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import type { ActionHandler } from '../shared'

/**
 * `computer/notify`: a notification on the screen of the computer running the
 * desktop app, shown by the desktop app ([internal ref] D3).
 *
 * The title and the body arrive rendered. Run data never fails the step: a
 * title over 100 characters and a body over 500 are cut with an ellipsis, a
 * title that renders empty is the automation's name (`computer-notify-service`).
 * The request goes through the `ComputerHost` port, which knows whether the
 * family is on, whether a desktop app is there and what it can do; the step's
 * output is built from the request, `{ shown: true }`, since a reply carries
 * no result.
 */
export const handleComputerNotify: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
    const args = computerNotifyArgs({
      title: props['title'],
      body: props['body'],
      automationName: automation.name,
    })
    return yield* computerOutcome(Effect.as(host.notify(args), { shown: true }), {
      automation: automation.name,
      step: String(action['name'] ?? ''),
    })
  }).pipe(
    Effect.withSpan('automations.handle-computer-notify', { attributes: actionAttributes(action) })
  )
