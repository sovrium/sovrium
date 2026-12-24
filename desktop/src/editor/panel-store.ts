/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The panel's state held outside React, fed by the builder's frames.
 *
 * One store per window, subscribed to the frame hub once: React reads it with
 * `useSyncExternalStore`, so a re-render or a remount never replays a frame
 * twice or misses one.
 */

import { decodePanelFrame } from './frames'
import { INITIAL_PANEL_STATE, panelReducer, type PanelEvent, type PanelState } from './panel-state'
import type { FrameHub } from './frame-hub'

export interface PanelStore {
  readonly getState: () => PanelState
  readonly dispatch: (event: PanelEvent) => void
  readonly subscribe: (onChange: () => void) => () => void
}

export const createPanelStore = (hub: FrameHub): PanelStore => {
  let state = INITIAL_PANEL_STATE
  const listeners = new Set<() => void>()
  const dispatch = (event: PanelEvent): void => {
    const next = panelReducer(state, event)
    if (next === state) return
    state = next
    listeners.forEach((onChange) => onChange())
  }
  hub.subscribe((payload) => {
    const frame = decodePanelFrame(payload)
    if (frame !== undefined) dispatch({ kind: 'frame', frame })
  })
  hub.release()
  hub.subscribeSignIn((signIn) => dispatch({ kind: 'pane-sign-in', state: signIn }))
  return {
    getState: () => state,
    dispatch,
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
  }
}
