/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE ANCHORED-POPUP PROBES.
 *
 * They live in the NEUTRAL helper area rather than beside the console specs because
 * what they measure is the `select` island's, not the console's: it ships in every
 * Sovrium app, so `specs/pages/form-controls/select.spec.ts` asserts it on a plain page
 * and the console specs assert it again on two of the console's own surfaces.
 *
 * A `select` is the one control in the kit whose open form is drawn OUTSIDE its
 * own subtree: Base UI portals the popup to the document and positions it from
 * a floating-UI anchor. So nothing about the open state can be read from the
 * island's own box, and nothing about it can be asserted by class name either —
 * the placement is computed at open time from the viewport, and a recipe that
 * asked for the right thing while the positioner overruled it would still be
 * wrong on screen.
 *
 *   /ui-kit/select   trigger 571x36 at (529, 455); popup 103.70x122 at
 *                    (529, 398) — `popup.top - trigger.bottom = -93.00`, and
 *                    the popup covers the FULL 36 px of the trigger
 *   /ui-kit          the scene's select: trigger 160x36, popup 65.78x94 —
 *                    overlap 36.00 px, popup 65.78 px under a 160 px trigger
 *   searchable       popup left edge 232.00 px inside the control's left edge,
 *                    which is exactly `(571 - 107) / 2`: `align: 'center'`
 *
 * The readings come from BOUNDING BOXES, never from `data-side` / `data-align`.
 * Those attributes describe what the positioner decided; a criterion reading
 * them would agree with a positioner that decided wrongly, and would fail a
 * correct implementation that reached the same painted result another way.
 */

import { expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

const round2 = (value: number): number => Math.round(value * 100) / 100

/** A bounding box that must exist, with the element named if it does not. */
const boxOf = async (locator: Locator, what: string): Promise<DOMRect> => {
  const box = await locator.boundingBox()
  expect(box, `${what} has no bounding box — it did not render`).not.toBeNull()
  return box as DOMRect
}

/**
 * The smallest an option row may be: WCAG 2.2 SC 2.5.8 (Target Size, Minimum)
 * asks for 24 by 24 CSS px.
 *
 * It is the accessibility bound, not the recipe's own row height: a recipe may draw a
 * taller row, and the floor still fails a row a reader cannot hit.
 */
export const MINIMUM_TARGET_PX = 24

/**
 * Resolves once every animation on the open popup's surface has finished.
 *
 * shadcn/ui's popup content opens with `fade-in-0 zoom-in-95` and
 * `slide-in-from-top-2`, so a box read the instant the list is visible lands a few px
 * above where it comes to rest and 5 % narrower than it will be — far enough to read as
 * overlapping the trigger it is about to clear. Placement is a statement about the
 * popup at rest, so it is read at rest.
 */
export const settleOpenPopup = (popup: Locator): Promise<void> =>
  popup.evaluate(async (element) => {
    const surface = element.closest('[data-slot$="-content"]') ?? element
    await Promise.all(
      surface.getAnimations({ subtree: true }).map((animation) =>
        animation.finished.then(
          () => undefined,
          () => undefined
        )
      )
    )
  })

/** Where an anchored popup landed relative to the control that opened it. */
export interface PopupPlacement {
  /** `popup.top - trigger.bottom`. Negative means the popup started above it. */
  readonly gapBelowTrigger: number
  /** How many px of the trigger's height the popup covers. 0 when it is clear. */
  readonly verticalOverlapPx: number
  /** `popup.left - trigger.left`. 0 means pinned to the control's left edge. */
  readonly leftOffsetPx: number
  readonly popupWidth: number
  readonly triggerWidth: number
}

/**
 * Read one open popup against its trigger, in one pass over both boxes, once
 * its open animation has settled (see `settleOpenPopup`).
 */
export const popupPlacementAgainst = async (
  trigger: Locator,
  popup: Locator,
  what: string
): Promise<PopupPlacement> => {
  await settleOpenPopup(popup)
  const [anchor, floating] = await Promise.all([
    boxOf(trigger, `${what} (the trigger)`),
    boxOf(popup, `${what} (the popup)`),
  ])
  return {
    gapBelowTrigger: round2(floating.y - (anchor.y + anchor.height)),
    verticalOverlapPx: round2(
      Math.max(
        0,
        Math.min(anchor.y + anchor.height, floating.y + floating.height) -
          Math.max(anchor.y, floating.y)
      )
    ),
    leftOffsetPx: round2(floating.x - anchor.x),
    popupWidth: round2(floating.width),
    triggerWidth: round2(anchor.width),
  }
}

/**
 * Assert an open popup leaves the control that opened it visible.
 *
 * The failure this catches is a popup drawn OVER the trigger, which then cannot be
 * seen, so the measurement is the overlap and not the offset: a popup that starts a few
 * px above the trigger's bottom but still leaves the field readable would be a cosmetic
 * nit, while one covering the field is the defect.
 */
export const expectPopupClearOfTrigger = async (
  trigger: Locator,
  popup: Locator,
  what: string
): Promise<PopupPlacement> => {
  const placement = await popupPlacementAgainst(trigger, popup, what)
  expect(
    placement.verticalOverlapPx,
    `${what}: the open popup covers ${String(placement.verticalOverlapPx)} px of its own trigger ` +
      `(popup.top - trigger.bottom = ${String(placement.gapBelowTrigger)})`
  ).toBe(0)
  return placement
}

/** One element inside a control that paints a border a reader can see. */
export interface BorderedBox {
  readonly tag: string
  readonly widths: readonly number[]
}

/**
 * Every descendant of `selector` — the root included — painting a border a
 * reader can SEE: a non-zero width on an edge whose colour is not fully
 * transparent.
 *
 * Read from the COMPUTED style rather than from the class list: a base rule can
 * paint a frame no utility asked for, and a class-list check would report a
 * clean control while the reader sees two frames.
 *
 * The colour matters as much as the width. shadcn/ui's `InputGroupButton` (the
 * combobox's trigger) keeps a 1 px `border-transparent` so its focus ring has an
 * edge to draw on; it reserves the pixel and paints nothing, so counting widths
 * alone would report a second frame no reader sees.
 */
export const visibleBorderedBoxesWithin = (
  page: Page,
  selector: string
): Promise<readonly BorderedBox[]> =>
  page.evaluate((root: string) => {
    const host = globalThis.document.querySelector(root)
    if (host === null) return []
    const found: { tag: string; widths: number[] }[] = []
    // A fully transparent colour computes to `rgba(r, g, b, 0)` or to a
    // modern-syntax colour ending `/ 0)`.
    const transparent = /(?:,|\/)\s*0\)$/
    const walk = (element: Element): void => {
      const style = globalThis.getComputedStyle(element)
      const edges = (['top', 'right', 'bottom', 'left'] as const).map((side) => ({
        width: Number.parseFloat(style.getPropertyValue(`border-${side}-width`)),
        color: style.getPropertyValue(`border-${side}-color`),
      }))
      if (
        edges.some(
          (edge) => edge.width > 0 && edge.color !== 'transparent' && !transparent.test(edge.color)
        )
      ) {
        found.push({ tag: element.tagName, widths: edges.map((edge) => edge.width) })
      }
      for (const child of element.children) walk(child)
    }
    walk(host)
    return found
  }, selector)

/**
 * How far the DOCUMENT moves under a wheel gesture.
 *
 * The pointer is parked over the middle of the viewport first: a wheel event is
 * delivered to whatever sits under the cursor, and a gesture aimed at nothing
 * scrolls nothing — which reads exactly like a scroll lock and would make a
 * lock criterion pass against a page that has none.
 *
 * The admin console is the one surface this does NOT apply to: its shell is
 * `h-screen overflow-hidden`, so the document never scrolls there: a console
 * probe reads its one scrolling region, `ADMIN_CONTENT_SCROLLER` in
 * `specs/admin/console/_helpers.ts`, instead.
 */
export const documentScrollDelta = async (page: Page, pixels: number): Promise<number> => {
  const read = (): Promise<number> =>
    page.evaluate(() => globalThis.document.scrollingElement?.scrollTop ?? 0)
  const before = await read()
  const viewport = page.viewportSize()
  await page.mouse.move((viewport?.width ?? 1280) / 2, (viewport?.height ?? 720) / 2)
  await page.mouse.wheel(0, pixels)
  await page.waitForTimeout(400)
  return round2((await read()) - before)
}
