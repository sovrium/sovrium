/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The UI test harness's page: one fixture view, chosen by the hash.
 *
 * `harness.html#messages-view` mounts the engine's `MessagesView`. A new
 * fixture view is a row in {@link PAGES}; the test opens it through
 * `specs/fixtures/desktop-shell.ts`. Built by `vite build --mode harness` only,
 * never into the shell's `dist/`.
 */

import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '../engine-ui.css'
import { StrictMode, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { EDITOR_PAGES } from './editor-pages'
import { START_PAGES } from './start-pages'
import { MessagesViewPage } from './messages-view-page'

/** Fixture view by hash name. */
const PAGES: Readonly<Record<string, () => ReactElement>> = {
  'messages-view': MessagesViewPage,
  ...EDITOR_PAGES,
  ...START_PAGES,
}

const name = decodeURIComponent(window.location.hash.replace(/^#/, ''))
const Page = PAGES[name]
const root = document.getElementById('harness')
if (root === null) throw new Error('harness.html has no #harness element.')
if (Page === undefined) {
  root.textContent = `No harness page "${name}". Known: ${Object.keys(PAGES).join(', ')}.`
} else {
  createRoot(root).render(
    <StrictMode>
      <Page />
    </StrictMode>
  )
}
