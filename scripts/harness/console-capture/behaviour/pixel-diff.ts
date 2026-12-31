/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The changed share of a viewport between explore's `before` and `after`
 * shots. Pure over the two PNG buffers.
 *
 * Kept apart from `action-signals.ts` so that the verdict logic does not pull
 * `pngjs` and `pixelmatch` into everything that only reads a record.
 */

import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

/**
 * Per-pixel colour tolerance handed to pixelmatch: lenient enough that
 * anti-aliasing and sub-pixel text do not count, strict enough that a theme
 * flip or a state colour does.
 *
 * pixelmatch 8 measures an OKLab HyAB distance. The value is the middle of the
 * band in which the verdict against `PIXEL_DIFF_THRESHOLD` (0.1 %) holds over a
 * corpus of before/after pairs; a wider tolerance loses a filter button whose
 * change is 0.14 %.
 */
const PIXEL_TOLERANCE = 0.093

/**
 * Share of pixels (0..1) that differ between two PNGs. Shots of different
 * sizes (a page that grew, a scrollbar that appeared) count as fully changed:
 * the layout moved, which is the opposite of nothing.
 */
export const pixelDiffRatio = (before: Uint8Array, after: Uint8Array): number => {
  const a = PNG.sync.read(Buffer.from(before))
  const b = PNG.sync.read(Buffer.from(after))
  if (a.width !== b.width || a.height !== b.height) return 1
  const total = a.width * a.height
  if (total === 0) return 0
  const changed = pixelmatch(a.data, b.data, undefined, a.width, a.height, {
    threshold: PIXEL_TOLERANCE,
    includeAA: false,
  })
  return changed / total
}
