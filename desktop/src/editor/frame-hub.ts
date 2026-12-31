/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder's frames, held from the window's first instant until the editor
 * takes them.
 *
 * The native side emits `builder:event` as soon as the builder is ready, which
 * can be before the editor's chunk has loaded. Listening here, synchronously
 * at boot and before anything is awaited, means no frame is lost to that race:
 * frames are kept, in order, until the editor subscribes and drains them.
 *
 * When Sovrium reopens several apps, a builder can be ready before this page
 * listens at all. So once it listens, the page asks for this window's `ready`
 * frame, which the native side keeps for as long as that builder runs, and
 * takes the answer unless it has heard one meanwhile.
 *
 * Only this window's frames: another window's builder sends its own panel
 * the same event (`listenHere`).
 *
 * The payloads are not decoded here: that is the editor's (`frames.ts`), so
 * the shell's first chunk carries no schema runtime.
 *
 * The pane's sign-in state (`pane:sign-in`) is held here too, from the same
 * first instant: the native side can refuse the pane before the editor has
 * loaded. Only its last state is kept, and only a payload that is exactly
 * `{"state":"refused"}`, `{"state":"first-account"}` or `{"state":"clear"}`;
 * anything else is ignored.
 */

import { listenHere } from '../own-events'
import { builderReady } from './ipc'
import { decodePaneSignIn, type PaneSignIn } from './panel-state'

/** The panel event the native side emits for each builder frame (the frozen contract's). */
const BUILDER_EVENT = 'builder:event'

/** The panel event the native side emits when the pane's sign-in is refused, then cleared. */
const PANE_SIGN_IN_EVENT = 'pane:sign-in'

export interface FrameHub {
  /**
   * Receive every frame: first those held so far, in order, then each one as
   * it comes. Returns the unsubscribe.
   */
  readonly subscribe: (onFrame: (payload: unknown) => void) => () => void
  /** Stop holding frames for a later subscriber: the editor has them. */
  readonly release: () => void
  /**
   * Receive the pane's sign-in state: the last one so far, if any, then each
   * one as it comes. Returns the unsubscribe.
   */
  readonly subscribeSignIn: (onState: (state: PaneSignIn) => void) => () => void
}

/** A payload that says it is `ready`; the editor decodes it before it believes it. */
export const saysReady = (payload: unknown): boolean =>
  typeof payload === 'object' &&
  payload !== null &&
  (payload as { readonly type?: unknown }).type === 'ready'

/** Start listening now; call before the first `await` of the boot. */
export const startFrameHub = (): FrameHub => {
  const held: unknown[] = []
  const subscribers = new Set<(payload: unknown) => void>()
  let holding = true
  let heardReady = false
  const deliver = (payload: unknown): void => {
    if (saysReady(payload)) heardReady = true
    if (holding) held.push(payload)
    subscribers.forEach((onFrame) => onFrame(payload))
  }
  void listenHere<unknown>(BUILDER_EVENT, (event) => deliver(event.payload))
    .then(builderReady)
    .then((kept) => {
      if (!heardReady && saysReady(kept)) deliver(kept)
    })
    .catch(() => {
      // No event channel means no builder in this window: nothing to hold.
    })
  let signIn: PaneSignIn | undefined
  const signInSubscribers = new Set<(state: PaneSignIn) => void>()
  void listenHere<unknown>(PANE_SIGN_IN_EVENT, (event) => {
    const state = decodePaneSignIn(event.payload)
    if (state === undefined) return
    signIn = state
    signInSubscribers.forEach((onState) => onState(state))
  }).catch(() => {
    // No event channel means no pane in this window: nothing to hold.
  })
  return {
    subscribe: (onFrame) => {
      held.forEach((payload) => onFrame(payload))
      subscribers.add(onFrame)
      return () => {
        subscribers.delete(onFrame)
      }
    },
    release: () => {
      holding = false
      held.length = 0
    },
    subscribeSignIn: (onState) => {
      if (signIn !== undefined) onState(signIn)
      signInSubscribers.add(onState)
      return () => {
        signInSubscribers.delete(onState)
      }
    },
  }
}
