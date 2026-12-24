/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerHost } from '@/application/ports/services/computer-host'
import { clipboardTextLength } from '@/domain/models/app/automations/actions/computer/computer-clipboard-service'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import { propsOf, textProp, whereOf } from './computer-props'
import type { ActionHandler } from '../shared'

/**
 * `computer/clipboard`: the rendered text put on the clipboard of the
 * computer running the desktop app, which writes it ([internal ref] D3).
 *
 * A text over the limit is refused before the desktop app is asked, never
 * cut. The desktop app's reply carries no result, so the output is built here:
 * `{ copied: true, length }`, the length in characters. Run history keeps that
 * and never the text (its prop is masked in the step's record,
 * `run/secret-props.ts`). Nothing reads the clipboard.
 */
export const handleComputerClipboard: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const text = textProp(propsOf(action), 'text')
    return yield* computerOutcome(
      Effect.as(host.clipboard(text), { copied: true, length: clipboardTextLength(text) }),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-clipboard', {
      attributes: actionAttributes(action),
    })
  )
