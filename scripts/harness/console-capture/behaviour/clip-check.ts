/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a shot hides content the page holds — measured on the SCROLL
 * CONTAINERS, never on the document's height.
 *
 * ## Why the document height is the wrong question
 *
 * The console's data pages use a FILL shell: the page is exactly one viewport
 * and the grid scrolls inside it, by design. Flagging any element that scrolls
 * vertically would, at 1024 x 768, include the SIDEBAR's own nav list and read
 * "clipped" for a correct layout, drowning the real clipping: a grid whose
 * columns are cut at the right edge.
 *
 * So the page reports every scroll container (`overflow: auto | scroll`) that
 * holds more than it shows, on each axis, and whether it sits in the chrome
 * (sidebar, header). {@link clipVerdict} keeps the content regions, at least
 * {@link MIN_REGION_PX} along the clipped axis, hiding more than
 * {@link SLACK_PX}; plus the unlock self-check (`unlockFailed`). Each reason is
 * recorded in `clippedBy` (`unlock`, `x:<region>`, `y:<region>`), so a reader
 * can tell a cut grid from a scrolling list. Pure, except {@link readClipRegions}.
 */

import type { Page } from '@playwright/test'

/** A region narrower/shorter than this along the axis is a widget, not content. */
export const MIN_REGION_PX = 120

/** Sub-pixel rounding and focus rings: below this nothing is hidden. */
export const SLACK_PX = 4

export interface ClipRegion {
  readonly axis: 'x' | 'y'
  /** The visible extent along the axis (`clientWidth` / `clientHeight`). */
  readonly client: number
  /** The content extent along the axis (`scrollWidth` / `scrollHeight`). */
  readonly scroll: number
  /** Inside the sidebar or the header: navigation chrome, never a clipped shot. */
  readonly chrome: boolean
  /** A short name for the record: `data-slot`, `data-testid`, `id`, or the tag. */
  readonly label: string
}

/** The `clippedBy` reasons of a shot; empty when nothing is clipped. Pure. */
export const clipVerdict = (
  regions: readonly ClipRegion[],
  unlockFailed: boolean
): readonly string[] => {
  const cut = regions.filter(
    (r) => !r.chrome && r.client >= MIN_REGION_PX && r.scroll - r.client > SLACK_PX
  )
  return [...(unlockFailed ? ['unlock'] : []), ...new Set(cut.map((r) => `${r.axis}:${r.label}`))]
}

/** Every scroll container of the page that holds more than it shows, on either axis. */
export const readClipRegions = (page: Page): Promise<readonly ClipRegion[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')].flatMap((el) => {
      const style = getComputedStyle(el)
      // eslint-disable-next-line unicorn/consistent-function-scoping -- runs inside page.evaluate, which serialises the function: it cannot reach module scope
      const scrolls = (v: string): boolean => v === 'auto' || v === 'scroll'
      const chrome =
        el.closest(
          '[data-slot="sidebar"], [data-sidebar-root], header, [data-testid="chrome-end"]'
        ) !== null
      const label =
        el.getAttribute('data-slot') ??
        el.getAttribute('data-testid') ??
        (el.id === '' ? el.tagName.toLowerCase() : `#${el.id}`)
      const out: {
        axis: 'x' | 'y'
        client: number
        scroll: number
        chrome: boolean
        label: string
      }[] = []
      if (scrolls(style.overflowY) && el.scrollHeight > el.clientHeight)
        out.push({ axis: 'y', client: el.clientHeight, scroll: el.scrollHeight, chrome, label })
      if (scrolls(style.overflowX) && el.scrollWidth > el.clientWidth)
        out.push({ axis: 'x', client: el.clientWidth, scroll: el.scrollWidth, chrome, label })
      return out
    })
  )
