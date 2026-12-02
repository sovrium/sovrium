/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The client runtime a document references: the content-hashed names of its
 * stable-named entries, and the `modulepreload` hrefs of the runtime features
 * it loads (`core` for an interactive page, `navigation` for one taking part in
 * in-page navigation). Split from `page-document-assembly.tsx`, its consumer.
 */

import { logError } from '@/infrastructure/logging/logger'
import {
  hasInteractiveFeatures,
  runtimeFeaturesOf,
} from '@/presentation/render/page/page-interactivity'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { IslandBuilder } from '@/presentation/render/page/page-document-assembly'

/** No hashed names known: every client script keeps its stable path. */
const NO_HASHED_SCRIPT_PATHS: Readonly<Record<string, string>> = {}

/**
 * The hashed client-script paths for this document. Never rejects: a failure
 * degrades to the stable names, which the server still answers.
 */
export async function resolveClientScriptPaths(
  islandBuilder?: IslandBuilder
): Promise<Readonly<Record<string, string>>> {
  if (islandBuilder?.clientScriptPaths === undefined) return NO_HASHED_SCRIPT_PATHS
  try {
    return await islandBuilder.clientScriptPaths()
  } catch (error) {
    logError('[RENDER] Failed to resolve hashed client script paths', error)
    return NO_HASHED_SCRIPT_PATHS
  }
}

/**
 * The `modulepreload` hrefs for the client runtime features this page loads.
 *
 * The loader imports each feature's chunk only once it runs, which is after
 * parsing; a link in `<head>` starts that fetch at parse time instead, so the
 * feature initializes before `load`, as a static import would. Empty for a
 * page that loads no client runtime. Never rejects: a failure degrades to no
 * links, and the loader still imports the chunk on its own.
 */
export async function resolveClientRuntimePreloadHrefs(
  page: Page,
  components: App['components'],
  navigation: boolean,
  islandBuilder?: IslandBuilder
): Promise<readonly string[]> {
  if (islandBuilder?.clientRuntimePreloads === undefined) return []
  const features = runtimeFeaturesOf(hasInteractiveFeatures(page, components), navigation)
  if (features.length === 0) return []
  try {
    const preloads = await islandBuilder.clientRuntimePreloads()
    return [...new Set(features.flatMap((feature) => preloads[feature] ?? []))]
  } catch (error) {
    logError('[RENDER] Failed to resolve client runtime preloads', error)
    return []
  }
}
