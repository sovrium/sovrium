/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Does this spinner DRAW, and does it TURN?"
 *
 * ─── WHY `toBeVisible()` IS THE WRONG INSTRUMENT HERE ───────────────────────
 *
 * A spinner that renders one empty, sized `<div>` has a 16x16 box, so Playwright calls
 * it VISIBLE while the reader sees nothing. An emptiness defect is invisible to a
 * visibility check, which is the whole reason this probe exists.
 *
 * ─── WHAT IS MEASURED, AND WHY BOTH HALVES ARE NEEDED ───────────────────────
 *
 * Two independent readings over the spinner's subtree, ITSELF INCLUDED — a
 * border-ring spinner animates on its own root and has no children at all, so
 * a probe that only looked at descendants would fail a correct implementation:
 *
 *  - {@link GlyphReading.painted} — elements that put ink on the page: an
 *    `<svg>`, a border of at least 1px in a non-transparent colour, or a
 *    non-transparent background. Zero means the box is empty.
 *  - {@link GlyphReading.animated} — elements carrying a running animation
 *    (`animation-name` other than `none` AND a non-zero duration). Zero means
 *    nothing turns.
 *
 * Neither alone is the criterion. Ink without motion is a static disc; motion without
 * ink is an animated nothing, which is what an empty `<div>` plus a keyframe gives. A
 * spinner is the conjunction, so both are asserted.
 *
 * ─── THE WIDTH IS THE LAID-OUT ONE, NEVER THE PAINTED RECTANGLE ────────────
 *
 * A spinner TURNS, and `getBoundingClientRect()` returns the axis-aligned box of the
 * turned element — so the reading of a square mark oscillates between its own width and
 * that width times √2 as it rotates, and a reading taken at an arbitrary phase says
 * nothing about the box the author sized. A small mark can then read wider than a
 * medium one, and a size ladder drawn correctly goes red.
 *
 * The LAYOUT width is invariant under a transform, so that is what is read:
 * `offsetWidth` where the element has one, and the computed `width` for an `<svg>`,
 * which has no `offsetWidth` and is what the spinner's mark actually is. The animation
 * is not frozen instead, because the sibling criterion asserts that the mark TURNS.
 *
 * {@link GlyphReading.glyphWidth} is the widest PAINTED box, not the root's — the root
 * always carries the author's `size-*` class whether or not anything is drawn inside
 * it, so measuring the root would report a scaling ladder for a spinner that draws
 * nothing. It is what tells a glyph that fills its box from one pinned at a fixed pixel
 * size: a mark hardcoded at `width="16" height="16"` would draw `sm`, `md` and `lg`
 * identically.
 *
 * ─── ONE `page.evaluate`, BY NECESSITY ──────────────────────────────────────
 *
 * Playwright serialises the function it is handed, so the body may close over
 * nothing from this module — the same constraint `_legibility-probes.ts`
 * documents, and the same reason the transparency test is written inline
 * rather than imported.
 */

import type { Locator } from '@playwright/test'

/** One spinner's subtree, as the two criteria read it. */
export interface GlyphReading {
  /** Elements in the subtree (root included) with a non-zero layout box. */
  readonly laidOut: number
  /** How many of those put ink on the page — `<svg>`, a border, or a fill. */
  readonly painted: number
  /** How many of those carry a running animation. */
  readonly animated: number
  /**
   * The widest painted box, in CSS pixels, as LAID OUT — a rotating mark's
   * axis-aligned rectangle is not it. `0` when nothing is painted.
   */
  readonly glyphWidth: number
  /** The spinner root's own width — the box the author sized. */
  readonly rootWidth: number
  /**
   * The spinner root's own height.
   *
   * Reported beside the width rather than folded into it because the two fail
   * differently and only one of them is obvious: an unstyled `<div>` is a BLOCK, so it
   * is as wide as whatever contains it while being exactly 0 px tall. A criterion
   * asserting width alone therefore passes on an element that occupies no vertical
   * space at all.
   */
  readonly rootHeight: number
}

/**
 * Read {@link GlyphReading} for the spinner element `locator` resolves to.
 *
 * `locator` must resolve to the spinner element itself (the one carrying
 * `data-component-type="spinner"`), not to the card around it: a preview card
 * paints its own border, which would satisfy {@link GlyphReading.painted}
 * without the spinner drawing anything.
 */
export const glyphReadingOf = (locator: Locator): Promise<GlyphReading> =>
  locator.evaluate((root) => {
    // Colours that put no ink on the page. `transparent` and an unset colour
    // both compute to `rgba(0, 0, 0, 0)` in Chrome; the trailing-zero-alpha
    // branch also covers an authored `oklch(... / 0)`, which the console's
    // oklch tokens make reachable.
    //
    // A regex rather than the `isOpaque` helper it reads as, because this body
    // is serialised by Playwright and may close over nothing — so a helper
    // would have to live inside it, where `unicorn/consistent-function-scoping`
    // correctly objects to a function using nothing from its enclosing scope.
    const INVISIBLE = /^$|^transparent$|[,/]\s*0(?:\.0+)?\s*\)$/

    const subtree = [root, ...Array.from(root.querySelectorAll('*'))]
    let laidOut = 0
    let painted = 0
    let animated = 0
    let glyphWidth = 0

    for (const element of subtree) {
      const box = element.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) continue
      laidOut += 1

      const style = globalThis.getComputedStyle(element)
      const hasBorder = (['top', 'right', 'bottom', 'left'] as const).some(
        (side) =>
          Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) >= 1 &&
          !INVISIBLE.test(style.getPropertyValue(`border-${side}-color`))
      )
      const drawsInk =
        element.tagName.toLowerCase() === 'svg' ||
        hasBorder ||
        !INVISIBLE.test(style.backgroundColor)

      if (drawsInk) {
        painted += 1
        // NOT `box.width`: the mark is turning, and the rectangle a rotated
        // element reports grows and shrinks with its angle. `offsetWidth` is
        // the border box as laid out; an `<svg>` has none, so its computed
        // `width` — the used value, which a transform also leaves alone —
        // stands in.
        const laidOutWidth =
          (element as Partial<HTMLElement>).offsetWidth ?? Number.parseFloat(style.width)
        glyphWidth = Math.max(glyphWidth, Number.isFinite(laidOutWidth) ? laidOutWidth : 0)
      }
      if (style.animationName !== 'none' && Number.parseFloat(style.animationDuration) > 0) {
        animated += 1
      }
    }

    const rootBox = root.getBoundingClientRect()
    return {
      laidOut,
      painted,
      animated,
      glyphWidth,
      rootWidth: rootBox.width,
      rootHeight: rootBox.height,
    }
  })
