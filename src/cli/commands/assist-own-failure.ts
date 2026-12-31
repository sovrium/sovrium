/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request the builder itself cannot go on with, for a reason that is no
 * AI's: the conversation it can no longer write down, for one. The request
 * ends with `internal`, once, and the next one is taken. What it already
 * changed stays, and its words say so.
 */

import { logError } from '@/infrastructure/logging/logger'
import { endOnError, type Core, type OutFrame } from './assist-session-core'

/** The frames a request ends on. */
const ENDS: ReadonlySet<string> = new Set(['done', 'stopped', 'error'])

/** `send`, noting in `ended` each request a frame ends. */
export const sendNotingEnds =
  (ended: Set<string>, send: (frame: OutFrame) => void) =>
  (frame: OutFrame): void => {
    const { type, turnId } = frame
    if (ENDS.has(type) && typeof turnId === 'string') ended.add(turnId)
    send(frame)
  }

/**
 * End request `turnId` on `cause`, a failure of the builder's own. A request
 * its end already answered is not ended twice, and a window that went away is
 * told nothing: the failure is only logged then.
 */
export const endOnOwnFailure = (core: Core, turnId: string, cause: unknown): void => {
  logError('[assist] a request failed', cause)
  if (core.closing || core.ended.has(turnId)) return
  const state = core.requests.get(turnId)
  if (state !== undefined) {
    // Nothing of it waits any more: neither a question, nor a card, nor "Finish it".
    state.stopped = true
    state.held = undefined
    state.question = undefined
    core.context.consents.withdraw(turnId)
  }
  endOnError(core, turnId, { kind: 'own-failure' })
}

/** Run `job` for request `turnId`, which ends in words if the builder itself fails. Never rejects. */
export const forRequest = async (
  core: Core,
  turnId: string,
  job: () => Promise<void>
): Promise<void> => {
  core.ended.delete(turnId)
  await job().catch((cause: unknown) => endOnOwnFailure(core, turnId, cause))
}
