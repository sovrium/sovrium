/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Listen to the events meant for THIS window, not every window's.
 *
 * The native side sends a window's own news (its builder's frames, its
 * download's progress, its state) with `emit_to(<window label>)`. Tauri's
 * global `listen` still hears those when they were sent to another window: a
 * listener registered for "any target" matches every event. With two apps
 * open, the first window's panel then took the second builder's `ready` and
 * named the wrong app. Listening on the current webview keeps the events sent
 * to this window and those sent to every window (`emit`), and drops the ones
 * sent to another.
 *
 * Outside a real window (the mocked page of the shell's specs, which has no
 * window metadata) it falls back to the global listener: the mock has one
 * page and ignores the target anyway.
 */

import { listen, type EventCallback, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'

/** The label of the webview this page runs in, when it runs in one. */
const ownLabel = (): string | undefined => {
  try {
    return getCurrentWebview().label
  } catch {
    // No window metadata: the mocked page.
    return undefined
  }
}

/** `listen`, kept to the events sent to this webview or to every webview. */
export const listenHere = <T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> => {
  const label = ownLabel()
  return label === undefined
    ? listen<T>(event, handler)
    : listen<T>(event, handler, { target: { kind: 'Webview', label } })
}
