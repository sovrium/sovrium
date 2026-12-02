/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazyImportIndex } from '@/cli/runtime/lazy-modules'
import { hasPageSearchComponent } from '@/domain/models/app/pages/has-page-search'
import { printJournalWarning } from '@/infrastructure/logging/cli-output'
import { formatRuntimeError } from '@/infrastructure/logging/format-runtime-error'
import type { AppEncoded } from '@/domain/models/app'

/**
 * Whether a config declares a page-scoped `search-input`, and therefore wants the
 * search artifacts materialized.
 *
 * The reload path holds the encoded `AppEncoded`; `hasPageSearchComponent`
 * reads only `.pages` and `.components` as an untyped tree, so it takes the
 * authored config as it is.
 *
 * The BOOT path no longer comes through here: `startServer` asks the same
 * question of the already-decoded `App` (`resolveEffectivePublicDir` in
 * `application/use-cases/server/start-server.ts`) and needs no cast at all.
 */
const needsSearchIndex = (rawApp: AppEncoded): boolean => hasPageSearchComponent(rawApp)

/**
 * Build the page-search index for a config, reporting failures to `onError`.
 *
 * The index is a BUILD ARTIFACT, not a lazily-computed response: it is written
 * under the data directory (`searchIndexDir`, never the app's `public/`
 * folder) and the static-asset route then serves it as an ordinary file. The BOOT emission belongs to `startServer` now, so this is
 * the RELOAD half only — a `--watch` developer who adds a page would otherwise
 * watch it render correctly and stay unfindable, silently, because the search
 * box keeps working and simply returns nothing. It runs before the watcher
 * reports the reload done, so "the page is live" and "the page is findable"
 * become true together.
 *
 * A failure is always swallowed: an index that could not be built must not
 * take the server down with it. `onError` decides only how it is REPORTED —
 * the watcher labels its line `[watch]`.
 */
const buildSearchIndex = async (
  rawApp: AppEncoded,
  searchDir: string,
  onError: (error: unknown) => void
): Promise<void> => {
  const { prebuildSearchIndex } = await lazyImportIndex()
  // `await`, not `return`: the indexer resolves with a value this function
  // deliberately does not surface, and returning `.catch(onError)` directly
  // would widen the result to `boolean | void`.
  await prebuildSearchIndex(rawApp, searchDir).catch(onError)
}

/** Rebuild the page-search index for a reloaded config. */
export const rebuildSearchIndex = async (rawApp: AppEncoded, searchDir: string): Promise<void> => {
  if (!needsSearchIndex(rawApp)) return
  return buildSearchIndex(rawApp, searchDir, (error) => {
    // A WARNING, not an error (T41): the reload itself succeeded and the pages
    // are live — only the search index behind them is stale. A multi-line cause
    // is split into stamped continuation rows by the printer.
    printJournalWarning('watch', `Search index not rebuilt: ${formatRuntimeError(error)}`)
  })
}
