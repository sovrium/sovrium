/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a reader sees while a page they asked for is still on its way.
 *
 * The content region is marked `aria-busy="true"` at once, so assistive
 * technology knows the region is about to change. After
 * {@link PROGRESS_DELAY_MS}, if the page has not arrived, a thin progress bar
 * shows and the region is drawn dimmed, so a reader always sees within that
 * delay that her click was taken, and a page that answers sooner shows
 * neither. All of it goes once the destination is in, or the navigation ends
 * any other way. A swap replaces the region node, so its busy mark leaves with it;
 * clearing is still explicit for the navigations that end without a swap.
 *
 * The bar is styled inline: it is drawn by client code whose classes no
 * stylesheet compiled for the page is guaranteed to carry. It takes the page's
 * primary colour.
 */

/** How long a navigation may wait on the server before the progress bar shows. */
export const PROGRESS_DELAY_MS = 100

/** How strongly a region waiting on the server is drawn. */
const DIMMED_OPACITY = '0.6'

/** The attribute naming the bar this module draws, so a second navigation reuses none of it. */
const BAR_ATTRIBUTE = 'data-sovrium-navigation-progress'

/** The bar's accessible name: the page's own word when the server gave one, else English. */
const progressLabel = (): string =>
  document.documentElement.dataset.navigationLoadingLabel ?? 'Loading page'

/** Draw the progress bar at the top of the viewport. */
function drawBar(): HTMLElement {
  const bar = document.createElement('div')
  bar.setAttribute(BAR_ATTRIBUTE, '')
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', progressLabel())
  bar.style.cssText =
    'position:fixed;top:0;left:0;z-index:2147483647;height:3px;width:10%;' +
    'background:var(--color-primary,currentColor);transition:width 8s cubic-bezier(.1,.7,.2,1)'
  document.body.append(bar)
  // Grows towards, never to, the end: the answer decides when it is done.
  requestAnimationFrame(() => {
    bar.style.width = '85%'
  })
  return bar
}

/**
 * Mark `regionId` busy now, and schedule the progress bar and the dimming
 * {@link PROGRESS_DELAY_MS} after `askedAt` (a `performance.now()` reading: the
 * click, which may precede this call by the time the engine took to load); the
 * returned call clears all three. A swap replaces the region node, so its busy
 * mark and its dimming leave with it.
 */
export function showPending(regionId: string, askedAt: number = performance.now()): () => void {
  const region = document.getElementById(regionId)
  region?.setAttribute('aria-busy', 'true')
  let bar: HTMLElement | undefined
  const show = (): void => {
    bar = drawBar()
    region?.style.setProperty('opacity', DIMMED_OPACITY)
  }
  const wait = PROGRESS_DELAY_MS - (performance.now() - askedAt)
  if (wait <= 0) show()
  const timer = wait > 0 ? setTimeout(show, wait) : undefined
  return () => {
    clearTimeout(timer)
    bar?.remove()
    document.querySelectorAll(`[${BAR_ATTRIBUTE}]`).forEach((stale) => stale.remove())
    region?.style.removeProperty('opacity')
    document.getElementById(regionId)?.removeAttribute('aria-busy')
  }
}
