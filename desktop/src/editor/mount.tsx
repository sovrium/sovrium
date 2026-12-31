/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor's entry: a lazy chunk the shell loads once the window has an
 * editor to show, a builder that is ready or a first launch with no app yet.
 *
 * It mounts the editor beside the shell's own chrome and hides that chrome in
 * the same moment, so the two never show at once. A first launch mounts at
 * once (Welcome); otherwise the editor mounts on the first `ready` frame that
 * decodes, and a payload that does not decode changes nothing.
 */

import '../engine-ui.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { EditorApp } from './editor-app'
import { decodePanelFrame } from './frames'
import { createPanelStore } from './panel-store'
import type { FrameHub } from './frame-hub'
import type { ListedApp } from './model'

export interface StartEditorOptions {
  readonly hub: FrameHub
  readonly firstRun: boolean
  readonly apps?: readonly ListedApp[]
  /** Take the shell's own chrome off the screen: the editor replaces it. */
  readonly hideShell: () => void
}

export interface EditorHandle {
  /** The boot learned there is no app yet: show Welcome if nothing else shows. */
  readonly firstRun: (apps: readonly ListedApp[]) => void
}

export const startEditor = (options: StartEditorOptions): EditorHandle => {
  let mounted = false
  const mount = (firstRun: boolean, apps: readonly ListedApp[] | undefined): void => {
    if (mounted) return
    mounted = true
    options.hideShell()
    const root = document.createElement('div')
    root.id = 'editor'
    document.body.append(root)
    createRoot(root).render(
      <StrictMode>
        <EditorApp
          store={createPanelStore(options.hub)}
          firstRun={firstRun}
          apps={apps}
        />
      </StrictMode>
    )
  }
  if (options.firstRun) mount(true, options.apps)
  else {
    const unsubscribe = options.hub.subscribe((payload) => {
      if (mounted || decodePanelFrame(payload)?.type !== 'ready') return
      queueMicrotask(() => {
        unsubscribe()
        mount(false, options.apps)
      })
    })
  }
  return { firstRun: (apps) => mount(true, apps) }
}
