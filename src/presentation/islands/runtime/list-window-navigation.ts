/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The windows of a paged list the server draws from `children`
 * (`render/registry/list-window-controls.tsx`), followed in place.
 *
 * Every control is a link to the page's address carrying the window it leads
 * to, so without this module it loads that page. With it, a press asks that
 * address for the list's region alone (`X-Sovrium-Partial: regions`) and puts
 * the answer in its place: one request per press, nothing else redrawn, a
 * press while one is pending ignored, an answer overtaken by a newer one
 * dropped. The rows are the server's, drawn for this reader as the page draws
 * them: nothing is drawn here.
 *
 *  - `numbered` pushes the address (Back and Forward step through windows),
 *    puts focus on the new current page, and scrolls to the list's top only
 *    when that top is above the screen.
 *  - The appending styles replace the address, keep the scroll position, and
 *    put focus on the new Load more or, on the last window, on the first row
 *    just shown; `infinite` also loads as its Load more comes into view.
 *  - The status element keeps its identity across the swap, so its new words
 *    are announced.
 *  - An answer that fails, misses the region or is refused (`503`, after its
 *    `Retry-After`) is followed as the link it is: a document load.
 *
 * A chunk of its own, imported by the one that follows the page's redrawn
 * regions (`channel-region-refresh.ts`) only on a page holding a paged list.
 */

import { followAddress } from './follow-address'
import { swapUnheldRegion } from './refetch-server-rendered-region'

/** The attribute naming a paged list's key, on its region. */
const WINDOW = 'data-list-window'
const REGION = 'data-sovrium-region'
const SHOWN = 'data-list-window-page'
const CONTROL = 'a[data-list-window-to]'
const STATUS = '[data-list-window-status]'

/** The longest wait a refusal is taken at its word for, in seconds. */
const LONGEST_WAIT_S = 60

/** The regions with a window being read, and the turn of each region's latest read. */
const pending = new WeakSet<HTMLElement>()
const turns = new WeakMap<HTMLElement, number>()

/** The address parameter naming a paged list's window: `<key>.page`. */
const paramOf = (region: Element): string => `${region.getAttribute(WINDOW) ?? ''}.page`

/** `href` read for `region` alone: its fresh copy, the seconds a refusal asks to wait, or nothing. */
async function askRegion(href: string, region: string): Promise<Element | number | undefined> {
  try {
    const response = await fetch(href, {
      credentials: 'include',
      cache: 'no-store',
      mode: 'same-origin',
      headers: { Accept: 'text/html', 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Regions': region },
    })
    if (response.status === 503) {
      const seconds = Number(response.headers.get('Retry-After') ?? '1')
      return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), LONGEST_WAIT_S) : 1
    }
    if (response.status !== 200) return undefined
    const parsed = new DOMParser().parseFromString(await response.text(), 'text/html')
    return parsed.querySelector(`[${REGION}="${CSS.escape(region)}"]`) ?? undefined
  } catch {
    return undefined
  }
}

/** The rows a region shows. */
const rowsOf = (region: HTMLElement): NodeListOf<HTMLElement> =>
  region.querySelectorAll<HTMLElement>(':scope > ul > li')

/** `live` drawn as `fresh`, its status element kept, its new words set on it. */
function swapWindow(live: HTMLElement, fresh: Element): void {
  const status = live.querySelector<HTMLElement>(STATUS)
  swapUnheldRegion({ live, fresh })
  live.setAttribute(SHOWN, fresh.getAttribute(SHOWN) ?? '1')
  const placed = live.querySelector(STATUS)
  if (status === null || placed === null) return
  const words = placed.textContent
  placed.replaceWith(status)
  status.textContent = words
}

/** Focus `target` where it is, without moving the screen. */
const focusInPlace = (target: HTMLElement | null | undefined): void =>
  target?.focus({ preventScroll: true })

/** After a press: focus where the reader goes on, and the list's top in view when it left it. */
function settleFocus(region: HTMLElement, rowsBefore: number): void {
  if (region.getAttribute('data-list-window-mode') === 'numbered') {
    focusInPlace(region.querySelector<HTMLElement>('[aria-current="page"]'))
    if (region.getBoundingClientRect().top < 0) region.scrollIntoView({ block: 'start' })
    return
  }
  const next = region.querySelector<HTMLElement>(CONTROL)
  if (next !== null) return focusInPlace(next)
  const first = rowsOf(region)[rowsBefore]
  if (first === undefined) return
  first.tabIndex = -1
  focusInPlace(first)
}

/** How a window change is asked: by a press (focus moves), by reaching the end, or by history. */
interface Move {
  readonly pressed: boolean
  readonly fromHistory: boolean
}

/** What a read overtaken by a newer one of the same region answers: nothing to place. */
const OVERTAKEN = Symbol('overtaken')

/** `region`'s window at `href`, read in its turn: the answer, or {@link OVERTAKEN}. */
async function readInTurn(
  region: HTMLElement,
  id: string,
  href: string
): Promise<Element | number | undefined | typeof OVERTAKEN> {
  const turn = (turns.get(region) ?? 0) + 1
  turns.set(region, turn)
  pending.add(region)
  region.setAttribute('aria-busy', 'true')
  const answer = await askRegion(href, id)
  if (turns.get(region) !== turn) return OVERTAKEN
  pending.delete(region)
  region.removeAttribute('aria-busy')
  return answer
}

/** `href` followed as the link it is, `seconds` from now. */
function followLink(href: string, seconds = 0): void {
  const follow = (): void => void followAddress(href)
  if (seconds > 0) setTimeout(follow, seconds * 1000)
  else follow()
}

/** The answer put in `region`'s place, the address and the focus kept in step. */
function place(region: HTMLElement, answer: Element, href: string, how: Move): void {
  const rowsBefore = rowsOf(region).length
  swapWindow(region, answer)
  watchInfinite()
  if (how.fromHistory) return
  if (region.getAttribute('data-list-window-mode') === 'numbered') {
    window.history.pushState(window.history.state, '', href)
  } else window.history.replaceState(window.history.state, '', href)
  if (how.pressed) settleFocus(region, rowsBefore)
}

/** Draw `region` at `href`'s window, or follow `href` when it cannot be drawn in place. */
async function moveTo(region: HTMLElement, href: string, how: Move): Promise<void> {
  const id = region.getAttribute(REGION)
  if (id === null) return followLink(href)
  if (pending.has(region) && !how.fromHistory) return
  const answer = await readInTurn(region, id, href)
  if (answer === OVERTAKEN) return
  if (typeof answer === 'number') return followLink(href, answer)
  // A region holding a mounted island or an open question is not written over: the link loads.
  if (answer === undefined || region.querySelector('[data-island],[data-confirm-dialog]')) {
    return followLink(href)
  }
  place(region, answer, href, how)
}

/**
 * The reader's own address showing the window `link` leads to: the link was
 * drawn with the address the region was last drawn under, and another list on
 * the page may have moved since, so only this list's window is taken from it.
 */
const addressOf = (link: HTMLAnchorElement, region: HTMLElement): string => {
  const param = paramOf(region)
  const target = new URL(link.href).searchParams.get(param)
  const url = new URL(window.location.href)
  if (target === null) url.searchParams.delete(param)
  else url.searchParams.set(param, target)
  return url.href
}

/** The region of a window control, and the address it leads to, when `target` is one. */
const controlOf = (target: EventTarget | null) => {
  const link = target instanceof Element ? target.closest<HTMLAnchorElement>(CONTROL) : null
  const region = link?.closest<HTMLElement>(`[${WINDOW}]`)
  return link && region ? { href: addressOf(link, region), region } : undefined
}

// Captured, so a press reaches this before the page's navigation hears it.
document.addEventListener(
  'click',
  (event) => {
    const plain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    const control =
      event.button === 0 && plain && !event.defaultPrevented && controlOf(event.target)
    if (!control) return
    event.preventDefault()
    void moveTo(control.region, control.href, { pressed: true, fromHistory: false })
  },
  true
)

/** An infinite list's Load more, followed once it comes into view. */
const reached = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    const control = entry.isIntersecting ? controlOf(entry.target) : undefined
    if (control) void moveTo(control.region, control.href, { pressed: false, fromHistory: false })
  })
})

function watchInfinite(): void {
  reached.disconnect()
  document
    .querySelectorAll(`[${WINDOW}][data-list-window-mode="infinite"] ${CONTROL}`)
    .forEach((control) => reached.observe(control))
}

// Back and Forward: each list drawn again at the window the address now names.
window.addEventListener('popstate', () => {
  const params = new URL(window.location.href).searchParams
  document.querySelectorAll<HTMLElement>(`[${WINDOW}]`).forEach((region) => {
    // A value the server would not read as named is redrawn: it answers its first window.
    const values = params.getAll(paramOf(region))
    const named = values.length === 0 ? '1' : values.join(',')
    if (named === region.getAttribute(SHOWN)) return
    void moveTo(region, window.location.href, { pressed: false, fromHistory: true })
  })
})

watchInfinite()
