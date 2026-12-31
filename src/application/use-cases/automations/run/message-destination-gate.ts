/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  MESSAGE_DERIVED_DESTINATION,
  messageDerivedDestinationRefusal,
} from '@/domain/models/app/automations/message-taint-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { StepContext } from './types'

/**
 * On a mail-started run, the refusal of a step sending to a destination that
 * derives from the message, logged without its value; none otherwise. A step
 * nested in a loop or a path is judged the same way, `loops` naming the loops
 * around it (outermost first) for its `{{loop.*}}` references.
 */
export const messageDestinationRefusal = (
  ctx: StepContext,
  rawAction: Readonly<Record<string, unknown>>,
  authored: unknown,
  loops: readonly string[] = []
): string | undefined => {
  if (ctx.messageDerived === undefined) return undefined
  const refusal = messageDerivedDestinationRefusal(
    rawAction,
    (authored ?? {}) as Readonly<Record<string, unknown>>,
    ctx.messageDerived,
    loops
  )
  if (refusal !== undefined) {
    logWarning(
      `[inbound-email] ${ctx.automation.name}: step '${String(rawAction['name'])}' refused, ${MESSAGE_DERIVED_DESTINATION}`
    )
  }
  return refusal
}
