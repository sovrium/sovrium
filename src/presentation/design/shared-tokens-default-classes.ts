/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared default-class composites for the island `*-default-classes.ts` files.
 *
 * Several islands draw the SAME var-with-fallback class strings
 * (`rounded-[…radius-md…]`, the focus-visible ring stack, the `transition-colors
 * duration-150` motion pair, the overlay popup surface). One module holds them, so a
 * token rename in `css-var.ts` updates every island at once.
 *
 * Only the byte-for-byte identical composites live here. Island-specific
 * variants (e.g. the select popup surface that omits `text-fg`, or the field
 * color-picker surface that adds `shadow-lg`) stay local to their file.
 *
 * NOTE: this file is intentionally named `*-default-classes.ts` so the Tailwind
 * arbitrary-value safelist scanner (`src/infrastructure/css/arbitrary-var-safelist.ts`,
 * which globs `*-default-classes.ts` in this directory) keeps emitting the
 * `var(--…,…)` arbitrary classes declared below.
 */

import { TOKENS as T, withVarFallback as v } from '@/presentation/design/css-var'

/**
 * `md` corner radius — the POPUP step: a menu, a popover, a dialog, a drawer.
 */
export const RADIUS_MD = `rounded-[${v('radius-md', T.radiusMd)}]`

/**
 * Keyboard focus ring (outline-none + 2px ring + 2px offset, themed colors).
 */
export const FOCUS_VISIBLE_RING = [
  'focus-visible:outline-none',
  'focus-visible:ring-2',
  'focus-visible:ring-offset-2',
  'focus-visible:ring-ring',
  'focus-visible:ring-offset-background',
].join(' ')

/**
 * The standard color transition for interactive surfaces.
 */
export const MOTION_COLORS = 'transition-colors duration-150'

/**
 * Overlay popup surface: themed border + overlay background + foreground text,
 * shared by the date and overlay islands. (The select and field variants differ
 * — see their local declarations.)
 */
export const POPUP_SURFACE = ['border', 'border-border', 'bg-popover', 'text-foreground'].join(' ')
