/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A yes that allows nothing, answered: its question is closed, or its card
 * expired. Nothing is written, and the person is told so.
 *
 * The answer names no request, so it ends none: another one may be running. An
 * expired card is the exception when its own request still waits on it: the
 * answer names that request and ends it, or it would wait for good. A yes that
 * names another plan than the open card's, or whose token was already used, comes
 * from no click on that card: it is logged, and the card stays open.
 */

import { logWarning } from '@/infrastructure/logging/logger'
import { errorWords } from './assist-error-words'
import { sendError, type Core } from './assist-session-core'
import type { HeldPlan, YesFrame } from './assist-consent'

/** The request that still waits on the card of `plan`, when there is one. */
const waitingOn = (core: Core, { turnId, subject }: HeldPlan) => {
  const state = turnId === undefined ? undefined : core.requests.get(turnId)
  const waits =
    state !== undefined &&
    !state.stopped &&
    subject.source === 'call' &&
    state.held === subject.call
  return waits ? state : undefined
}

/** Answer a yes that `spend` did not take. */
export const answerLateYes = (core: Core, yes: YesFrame): void => {
  const refused = core.context.consents.whyRefused(yes, Date.now())
  if (refused.why === 'other-plan') {
    logWarning('[assist] a yes that is not to the card it names was dropped')
    return
  }
  const words = errorWords('consent-expired', core.locale)
  const waiting = refused.why === 'expired' ? waitingOn(core, refused.plan) : undefined
  if (waiting !== undefined) waiting.held = undefined
  sendError(core, words, waiting?.turnId)
}
