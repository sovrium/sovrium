/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether anything may be read before the reader asks for it: the partial of a
 * link she is about to follow, asked for once the pointer or the focus has
 * rested on it (or a finger touched it) and kept for the click in the tab's
 * page store (`navigation/spa-nav-page-store.ts`); and the next page of a paged
 * element, read once its pager comes into view (`hooks/use-read-ahead.ts`).
 * One policy for both, so the reader's wish to save data is heard once.
 *
 * A prefetch is not a visit. It is the same partial request a click sends,
 * marked `X-Sovrium-Prefetch: 1`; nothing counts it, and nothing the page does
 * for a visit (its page view above all) runs until the answer is swapped in.
 */

/** What the browser and the page say about the reader's connection. */
export interface PrefetchConditions {
  /** `navigator.connection.saveData`: the reader asked the browser to save data. */
  readonly saveData?: boolean
  /** `navigator.connection.effectiveType`: `slow-2g`, `2g`, `3g` or `4g`. */
  readonly effectiveType?: string
  /** The server answered this page in its low-data mode. */
  readonly lowData?: boolean
}

/**
 * Whether a page may be fetched ahead of the click. A prefetch spends the
 * reader's data on a page they may never open, so it is skipped whenever they
 * or the operator asked to spend less of it, and on a connection so slow the
 * fetch would compete with the page they are reading.
 */
export function shouldPrefetch(conditions: PrefetchConditions): boolean {
  if (conditions.saveData === true || conditions.lowData === true) return false
  return conditions.effectiveType !== '2g' && conditions.effectiveType !== 'slow-2g'
}

/**
 * {@link shouldPrefetch} for the page on screen: the reader's connection, as
 * far as the browser says, and the low-data mode the server marks on the page.
 */
export function prefetchAllowed(): boolean {
  const { saveData, effectiveType } =
    (navigator as { readonly connection?: PrefetchConditions }).connection ?? {}
  const lowData = document.querySelector('[data-eco-low-data-badge]') !== null
  return shouldPrefetch({ saveData, effectiveType, lowData })
}
