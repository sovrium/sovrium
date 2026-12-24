/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A server-drawn list following a shared-filter channel, with no island.
 *
 * A `list` drawn through a `children` row template has its rows expanded by the
 * server, which owns `$record` and every per-row gate, so the client never
 * redraws a row itself. When the channel it listens on changes, the page is
 * rendered again under an address carrying the channel's conditions and term
 * (`?<channel>.<param>=`, which the server reads in `channel-row-lists.ts`) and
 * the list's region is swapped in place: the reader's own address is left as
 * it is, and nothing navigates.
 *
 * The subscription is the one every subscriber island uses
 * (`subscribeSharedFilter`), so a list hears what a grid hears: the bar's
 * events, and the value a publisher held in the DOM before this listened. That
 * first value is the one the server already drew, so it is only remembered.
 *
 * A split chunk, imported by the core runtime only on a page that holds such a
 * list, or a section drawn loading (most pages hold neither, and every page
 * loads the core); it follows the page's regions as it is evaluated, once per
 * document.
 */

import { isConditionKey } from '@/domain/models/app/pages/shared-filter-condition-service'
import { fetchRenderedPage, swapUnheldRegion } from './refetch-server-rendered-region'
import { subscribeSharedFilter, type PublishedValue } from './shared-filter-channel'

/** The attribute the server stamps on each region, naming its channel. */
const REGION_ATTRIBUTE = 'data-channel-region'

/** The channels already followed, so two regions on one channel subscribe once. */
const followed = new Set<string>()

/**
 * The page's address with `channel`'s params replaced by what `published` holds
 * that narrows rows: the bar's `filter`, the search term `q` and each
 * contributed condition. Another request param narrows nothing the server
 * draws here, so a change to one costs no page render.
 */
function addressFor(channel: string, published: PublishedValue | undefined): string {
  const url = withoutWindowsOn(channel, window.location.href)
  const prefix = `${channel}.`
  Array.from(url.searchParams.keys())
    .filter((key) => key.startsWith(prefix))
    .forEach((key) => url.searchParams.delete(key))
  Object.entries(published?.value ?? {})
    .filter(([param]) => param === 'filter' || param === 'q' || isConditionKey(param))
    .forEach(([param, value]) => url.searchParams.set(`${prefix}${param}`, value))
  return url.href
}

/**
 * `href` without the window of any paged list on `channel`: what the channel
 * narrows changed, so each such list starts again from its first window.
 */
function withoutWindowsOn(channel: string, href: string): URL {
  const url = new URL(href)
  document
    .querySelectorAll(`[${REGION_ATTRIBUTE}="${CSS.escape(channel)}"][data-list-window]`)
    .forEach((list) => url.searchParams.delete(`${list.getAttribute('data-list-window')}.page`))
  return url
}

/**
 * Redraw every region `selector` matches from the page rendered at `href`. The
 * live and fresh regions pair in document order, which the conditions cannot
 * change: they narrow the rows INSIDE each region, never the regions. A region
 * holding a mounted island or an open confirm gate is left alone, and the swap is
 * skipped when `isCurrent` says a later read superseded this one, so a slow
 * answer never overwrites a newer one.
 */
async function refreshRegionsFrom(
  selector: string,
  href: string,
  isCurrent: () => boolean
): Promise<void> {
  const rendered = await fetchRenderedPage(href)
  if (!rendered || !isCurrent()) return
  const fresh = Array.from(rendered.querySelectorAll(selector))
  Array.from(document.querySelectorAll<HTMLElement>(selector)).forEach((live, index) => {
    const copy = fresh[index]
    if (copy) swapUnheldRegion({ live, fresh: copy })
  })
}

/** Redraw `channel`'s regions each time the address its conditions make changes. */
function follow(channel: string): void {
  const selector = `[${REGION_ATTRIBUTE}="${CSS.escape(channel)}"]`
  let published: PublishedValue | undefined
  let drawn: string | undefined
  let reads = 0
  subscribeSharedFilter(channel, (update) => {
    published = update(published)
    const address = addressFor(channel, published)
    if (drawn === undefined || address === drawn) {
      drawn = address
      return
    }
    drawn = address
    // The reader's own address drops those windows too; lists on other channels keep theirs.
    const kept = withoutWindowsOn(channel, window.location.href)
    if (kept.href !== window.location.href)
      window.history.replaceState(window.history.state, '', kept)
    const read = ++reads
    void refreshRegionsFrom(selector, address, () => read === reads)
  })
}

/** Follow the channel of every region on the page. */
function followChannelRegions(): void {
  document.querySelectorAll<HTMLElement>(`[${REGION_ATTRIBUTE}]`).forEach((region) => {
    const channel = region.getAttribute(REGION_ATTRIBUTE)
    if (channel === null || followed.has(channel)) return
    followed.add(channel)
    follow(channel)
  })
}

/**
 * The sections the server drew loading, their read still running when the page
 * stopped waiting for it (`data-rows-pending`, `system-rows-template-resolver.ts`):
 * drawn again once the page has loaded, each paired with its copy by its region
 * id. They are asked for alone, as regions (`X-Sovrium-Regions`), so a
 * signed-in reader's server draws them and nothing else: the sections already
 * drawn, and their sources, are not read again. The new read joins the one
 * still running. A section still loading in the copy is asked again, at most
 * {@link PENDING_TRIES} times; a refusal (`503`) is one of the tries, asked
 * again once its `Retry-After` has passed. Still loading after the last, a
 * section shows the failure state the server drew into it, hidden
 * (`data-rows-failed`), through the same swap, and is no longer busy; its Retry
 * asks once more. A page closed meanwhile waits for nothing.
 */
const PENDING = '[data-rows-pending]'
const PENDING_TRIES = 3
const REGION = 'data-sovrium-region'
const BUSY_MARKS = ['data-rows-pending', 'aria-busy']

/** The longest wait a refusal is taken at its word for, in seconds. */
const LONGEST_WAIT_S = 60

/** The refill waiting out a refusal, cleared when the page goes away. */
let waiting: ReturnType<typeof setTimeout> | undefined
window.addEventListener('pagehide', () => clearTimeout(waiting))

/** The sections whose Retry asks again here, rather than loading the page anew. */
const retrying = new WeakSet<HTMLElement>()

/**
 * The sections showing their failure state now. Only there is a link the Retry:
 * once a refill draws the rows, a link among them opens its address.
 */
const failed = new WeakSet<HTMLElement>()

/** The seconds a refusal asks to wait: its `Retry-After`, else one. */
function waitOf(response: Response): number {
  const seconds = Number(response.headers.get('Retry-After') ?? '1')
  return Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0), LONGEST_WAIT_S) : 1
}

/** The page's regions `regions` drawn alone: the copy, the seconds a refusal asks to wait, or nothing. */
async function askRegions(regions: string): Promise<Document | number | undefined> {
  try {
    const response = await fetch(window.location.href, {
      credentials: 'include',
      cache: 'no-store',
      mode: 'same-origin',
      headers: {
        Accept: 'text/html',
        'X-Sovrium-Partial': 'regions',
        'X-Sovrium-Regions': regions,
      },
    })
    if (response.status === 503) return waitOf(response)
    if (!response.ok) return undefined
    return new DOMParser().parseFromString(await response.text(), 'text/html')
  } catch {
    return undefined
  }
}

/** A section still loading after its last try: its failure state shown, no longer busy. */
function showFailure(live: HTMLElement): void {
  const failure = live.querySelector('[data-rows-failed]')
  if (failure) swapUnheldRegion({ live, fresh: failure })
  BUSY_MARKS.forEach((name) => live.removeAttribute(name))
  failed.add(live)
  if (retrying.has(live)) return
  retrying.add(live)
  live.addEventListener('click', (event) => {
    if (!(event.target instanceof Element) || !event.target.closest('a')) return
    if (live.matches(PENDING)) return event.preventDefault()
    if (!failed.delete(live)) return
    event.preventDefault()
    BUSY_MARKS.forEach((name) => live.setAttribute(name, name === 'aria-busy' ? 'true' : ''))
    void drawPendingSections(1)
  })
}

async function drawPendingSections(tries: number): Promise<void> {
  const pending = Array.from(document.querySelectorAll<HTMLElement>(PENDING))
  if (pending.length === 0) return
  if (tries <= 0) return pending.forEach(showFailure)
  const asked = await askRegions(pending.map((live) => live.getAttribute(REGION)).join(','))
  if (typeof asked === 'number') {
    waiting = setTimeout(() => void drawPendingSections(tries - 1), asked * 1000)
    return
  }
  pending.forEach((live) => {
    const region = live.getAttribute(REGION)
    const fresh = asked && region && asked.querySelector(`[${REGION}="${CSS.escape(region)}"]`)
    if (!fresh) return
    swapUnheldRegion({ live, fresh })
    if (!fresh.matches(PENDING)) BUSY_MARKS.forEach((name) => live.removeAttribute(name))
  })
  return drawPendingSections(tries - 1)
}

followChannelRegions()
void drawPendingSections(PENDING_TRIES)
// A paged list's window controls, followed in place: their own chunk, on a page holding one.
// Not loaded, each control is still the link it is drawn as.
if (document.querySelector('[data-list-window]')) void import('./list-window-navigation')
