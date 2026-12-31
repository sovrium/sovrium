/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an app page's swap reaches outside the navigation engine
 * (`spa-nav-engine.ts`): the island runtime and the client runtime, each only
 * when a swap needs it, so two pages without islands swap without either ever
 * being downloaded.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import type { SwapContext, SwapIslands } from './spa-nav-swap'

/** The island entry the page names: its loading script, or the inert template naming it. */
const islandEntry = (): string | undefined =>
  toSafeRedirectPath(
    document.querySelector('script[src*="/assets/islands/"]')?.getAttribute('src') ??
      document.querySelector('template[data-island-entry]')?.getAttribute('data-island-entry')
  )

let islandRuntime: Promise<SwapIslands> | undefined

/**
 * The island runtime, when the page already runs it or the incoming region
 * holds an island; `undefined` when neither side has one, so two pages without
 * islands swap without it ever being downloaded.
 */
const islandsFor = (incoming: ParentNode): Promise<SwapIslands | undefined> => {
  const running = document.querySelector('script[src*="/assets/islands/"]') !== null
  if (islandRuntime === undefined && !running && incoming.querySelector('[data-island]') === null) {
    return Promise.resolve(undefined)
  }
  const entry = islandEntry()
  if (entry === undefined) return Promise.resolve(undefined)
  islandRuntime ??= import(/* @vite-ignore */ entry) as Promise<SwapIslands>
  return islandRuntime
}

/** The loaders an app page's swap is handed. */
export const CONTEXT: SwapContext = {
  islands: islandsFor,
  // The page's client runtime tag may name only `navigation`, so the loader will
  // not run `core` again: import the feature's chunk directly — the same module
  // the loader would, evaluated at most once per document.
  ensureClient: () => void import('../runtime/client-core-runtime').catch(() => undefined),
  // Asked of the client runtime by event, never imported: a module this engine
  // and that runtime both imported would become a chunk of its own, one more
  // script on every page loading both. A runtime that is not running yet fills
  // the whole document as it starts.
  fillSession: (root) =>
    root.dispatchEvent(new CustomEvent('sovrium:fill-session', { bubbles: true })),
}
