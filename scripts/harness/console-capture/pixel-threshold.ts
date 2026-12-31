/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * pixelmatch's per-pixel colour tolerance. pixelmatch 8 measures an OKLab HyAB
 * distance, where 7 measured a YIQ squared distance, so one number is not the
 * same tolerance under both.
 *
 * 0.102 is the middle of the band (0.101 to 0.103) in which no page of a console parity run changes
 * verdict between the two versions, at `--threshold 95` and at the 98 % bar. No value reproduces
 * version 7 page by page. A `--floor-from` file is a measurement under ONE metric: never gate a
 * pixelmatch-8 run on a floor scored by pixelmatch 7.
 */
export const DEFAULT_PIXEL_THRESHOLD = 0.102
