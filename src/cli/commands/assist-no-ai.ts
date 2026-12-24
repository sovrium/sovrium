/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No AI may be used now: the desktop app sends `provider: null`, in turn with
 * the other choices of AI. The AI held is dropped and sent nothing more, and
 * `ready` names no provider. A request running then stops at once, as on Stop
 * (its model call aborted, its changes kept), and ends `no-provider`, as every
 * request after it does until another AI is chosen. A request still waiting
 * before it runs (on its AI's check, or on the save made before it) ends
 * `no-provider` too, never unanswered.
 */

import { errorWords, providerPlaceOf } from './assist-provider'
import {
  forgetEarlier,
  releaseHold,
  sendError,
  sendReady,
  type ChosenProvider,
  type Core,
  type RequestState,
} from './assist-session-core'

/** Drop the AI held, stop the request running on it, and say no provider in a new `ready`. */
export const dropProvider = async (core: Core): Promise<void> => {
  const previous = core.hold
  core.hold = undefined
  if (previous !== undefined) core.placeDropped = providerPlaceOf(previous.provider)
  core.requests.forEach((state) => {
    if (state.held !== undefined || state.stopped) return
    state.dropped = true
    state.cancel.abort()
  })
  releaseHold(previous)
  sendReady(core)
}

/**
 * End a request whose run was cancelled because no AI may be used: what it
 * changed stays, nothing is resumed, and it is answered `no-provider`.
 * Whether it was one.
 */
export const endedForWantOfAi = (core: Core, state: RequestState): boolean => {
  if (state.dropped !== true) return false
  state.stopped = true
  state.held = undefined
  sendError(core, errorWords('no-provider', core.locale), state.turnId)
  return true
}

/**
 * End a request that found no AI held when it was about to run: the "no AI"
 * frame landed while it waited on its AI's check or on its save. It is
 * answered `no-provider`, as a request made after that frame is.
 */
export const endedBeforeItRan = (core: Core, state: RequestState): void => {
  state.stopped = true
  state.held = undefined
  sendError(core, errorWords('no-provider', core.locale), state.turnId)
}

/** A request runs again (Finish it, or a yes on its card): nothing held, its own cancel. */
export const rearm = (state: RequestState): void => {
  state.held = undefined
  state.stopped = false
  state.cancel = new AbortController()
  state.dropped = false
}

/**
 * A new choice of AI at another place than the AI before it (the one held, or
 * the one dropped since): no later request is reminded of the earlier exchanges.
 */
export const forgetIfMoved = (core: Core, provider: ChosenProvider): void => {
  const before = core.hold === undefined ? core.placeDropped : providerPlaceOf(core.hold.provider)
  if (before !== undefined && before !== providerPlaceOf(provider)) forgetEarlier(core)
  core.placeDropped = undefined
}
