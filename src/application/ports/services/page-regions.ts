/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one request asks of a render that answers some of a page's regions
 * alone.
 *
 * A render handed this tells the request which regions the page compiles
 * (each component the server draws from a read, by its id, with the tables its
 * drawing reads), and is told back which of them to draw. The page is then
 * drawn as it always is, for the same reader and through the same gates, with
 * nothing read for a component holding none of those regions. Everything that
 * decides the answer's status is still settled as for the whole page.
 */

import type { PageSections } from '@/application/ports/services/page-sections'

/** One region a page compiles. */
export interface PageRegion {
  readonly id: string
  /** The tables its drawing reads; `undefined` when they are not known. */
  readonly reads: readonly string[] | undefined
}

export interface PageRegions {
  /**
   * Called once, with the regions the page compiles, in page order. Answers
   * the ids of the regions to draw, or `undefined` to draw the whole page.
   */
  readonly only: (compiled: readonly PageRegion[]) => ReadonlySet<string> | undefined
}

/** What a request may ask of a render besides its page whole: its late sections apart, or some regions alone. */
export interface PageAnswerRequests {
  readonly sections?: PageSections
  readonly regions?: PageRegions
}
