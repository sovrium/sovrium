/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement } from 'react'

/**
 * `<link rel="modulepreload">` for island modules, one per href.
 *
 * The island entry is ONE deferred module script, and almost every island is
 * behind an `import()` it calls (see `@/presentation/islands/island-registry`).
 * Without a link, the entry's own imports are found only once the entry has
 * arrived, and an island's chunk only once the entry has run. A link here is
 * discovered at HTML-PARSE time, so those fetches start beside the entry and
 * its `import()` finds the island's chunk already in the module map.
 *
 * For `crud-form` the links are also a correctness fix: without them its chunk
 * mounts just after `load`, a `setInputFiles` lands on the SSR
 * `<input type="file">`, and React discards the value on its first render.
 * Measured by mutation: with these links 17/17 of
 * `[internal ref]` pass, with
 * them suppressed 7/17.
 *
 * Placed in `<head>` by `withIslandPreloadLinks` (`island-preload-head.ts`);
 * see `@/infrastructure/assets/island-preload-manifest` for how the hrefs are
 * derived from the emitted bundle.
 */
export function IslandPreloadLinks({
  hrefs,
}: {
  readonly hrefs?: readonly string[]
}): readonly ReactElement[] {
  return (hrefs ?? []).map((href) => (
    <link
      key={href}
      rel="modulepreload"
      href={href}
    />
  ))
}
