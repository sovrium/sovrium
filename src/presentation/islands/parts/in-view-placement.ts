/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a calendar panel that opens under its box sits so that all of it is
 * in the window — the collision handling a positioned popup gets, for a panel
 * laid out `absolute` under the box it belongs to (so it stays inside the
 * dialog it opens in, and inside the field's outside-press boundary).
 *
 * Under the box when it fits there; else above it when it fits there; else on
 * the roomier side, shifted back inside the window. Shifted left when it would
 * run past the window's right edge. Measured before paint, again whenever
 * `remeasure` changes (a month with one more week is taller).
 */

import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/** The gap between the panel and the window's edge, in px. */
const GAP = 4
const EDGE = 8

/** The side of its box a panel opened on, as the select's panel says it: `data-side`. */
export type PanelSide = 'top' | 'bottom'

/** Where the panel sits, and the side it opened on. */
export interface InViewPlacement {
  readonly style?: CSSProperties
  readonly side?: PanelSide
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(value, high))

/**
 * The side a panel `height` high opens on under or over a box at `anchor`, and
 * its top in the window when it fits on neither and has to be shifted.
 */
function sideInView(
  anchor: DOMRect,
  height: number,
  windowHeight: number
): { readonly side: PanelSide; readonly shiftedTop?: number } {
  const below = anchor.bottom + GAP
  const above = anchor.top - GAP - height
  if (below + height <= windowHeight - EDGE) return { side: 'bottom' }
  if (above >= EDGE) return { side: 'top' }
  const side = windowHeight - anchor.bottom >= anchor.top ? 'bottom' : 'top'
  const preferred = side === 'bottom' ? below : above
  return {
    side,
    shiftedTop: clamp(preferred, EDGE, Math.max(EDGE, windowHeight - EDGE - height)),
  }
}

/**
 * The panel's offsets from its positioned box, keeping it in the window, and the
 * side it opened on — see the module note.
 *
 * A panel under its box keeps its recipe's `top-full` and top margin; one over
 * its box is pinned by its bottom edge to the box's top, so its bottom margin is
 * the gap. Neither is written inline: the gap is the recipe's `mt-1 mb-1`, so
 * a `design.components` entry setting a margin on the side facing the box moves
 * the panel away from it on both sides alike. Only a panel that fits on
 * neither side is placed by an inline top, with no margin.
 */
export function useInViewPlacement(
  panel: RefObject<HTMLElement | null>,
  remeasure?: unknown
): InViewPlacement {
  const [placement, setPlacement] = useState<InViewPlacement>({})
  useLayoutEffect(() => {
    const element = panel.current
    const box = element?.offsetParent
    if (element === null || element === undefined || !(box instanceof HTMLElement)) return
    const anchor = box.getBoundingClientRect()
    // The layout size, not the drawn one: a popup still growing into its opening
    // animation is drawn smaller when this runs, and its full width would overflow.
    const { offsetWidth: width, offsetHeight: height } = element
    const { side, shiftedTop } = sideInView(anchor, height, window.innerHeight)
    const left = clamp(anchor.left, EDGE, Math.max(EDGE, window.innerWidth - EDGE - width))
    const vertical: CSSProperties =
      shiftedTop !== undefined
        ? { top: shiftedTop - anchor.top, marginTop: 0, marginBottom: 0 }
        : side === 'top'
          ? { top: 'auto', bottom: '100%' }
          : {}
    // No transition onto the placement: a popup's duration class, with the CSS
    // default of transitioning every property, would slide it in from off the screen.
    // A panel that animates in grows from the edge facing its box.
    const origin = { '--transform-origin': side === 'top' ? 'bottom' : 'top' } as CSSProperties
    setPlacement({
      side,
      style: { ...vertical, ...origin, left: left - anchor.left, transitionProperty: 'none' },
    })
  }, [panel, remeasure])
  return placement
}

/** The panel's `style` and `data-side`, to spread on it. */
export const placementAttributes = (
  placement: InViewPlacement
): { readonly style?: CSSProperties; readonly 'data-side'?: PanelSide } => ({
  style: placement.style,
  'data-side': placement.side,
})
