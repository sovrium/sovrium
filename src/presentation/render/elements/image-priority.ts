/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'

/**
 * Asked by an image its author left unconfigured: `true` once per page, for the
 * first such image the render reaches, which is then fetched first
 * (`fetchpriority="high"`, not lazy). Every later call answers `false`.
 */
export type ImagePriorityClaim = () => boolean

/** Outside a page render (a form, a panel drawn on its own) no image takes the priority. */
export const ImagePriorityContext = createContext<ImagePriorityClaim>(() => false)

/**
 * One page render's claim. `available` is `false` when the page already fetches
 * a `hero` image first, which keeps the priority. `renderToString` walks the
 * tree depth-first in document order, so the first image to ask is the first
 * one in reading order.
 */
export const imagePriorityClaim = (available: boolean): ImagePriorityClaim => {
  const claimed = new Set<'claimed'>()
  // eslint-disable-next-line functional/immutable-data -- the one write IS the claim: private to this render's closure, never escaping it
  return () => available && claimed.size === 0 && claimed.add('claimed').size === 1
}
