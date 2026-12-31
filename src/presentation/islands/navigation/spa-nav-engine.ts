/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The navigation engine of an app's pages: fetch a destination's partial (or
 * take the one fetched ahead of the click, or show at once the one kept from an
 * earlier visit in this tab and read it again behind it), swap it into
 * `<main id="main-content">`, push the address, announce the move, and follow
 * back and forward. What it keeps lives in one store (`spa-nav-page-store.ts`),
 * emptied whenever the reader or her access may have changed. Loaded by the
 * click interceptor (`spa-nav-interceptor.ts`) on the first intent, never with the page.
 *
 * It lives in the client runtime, not in the island bundle: a page with no
 * island takes part in navigation too, and must not download the island
 * runtime to do so. A swap bringing islands in imports the island entry the
 * page names, the module its own `<script>` loaded: one runtime, one cache.
 *
 * The operator console never runs this module: it has its own navigation
 * island (`spa-nav-controller.ts`), over its own region.
 */

import { prefetchAllowed } from '@/presentation/islands/runtime/prefetch-policy'
import { watchAccountChanges } from './spa-nav-account'
import { CONTEXT } from './spa-nav-context'
import { showPending } from './spa-nav-feedback'
import { runFullNavigation } from './spa-nav-leave'
import { readOpening, takeOpening } from './spa-nav-opening'
import { createPageStore } from './spa-nav-page-store'
import { fetchPartial, type FetchedPartial, type PartialAnswer } from './spa-nav-partial'
import { adoptAnswer, followParts, wholeAnswer } from './spa-nav-parts'
import { dropCarriedToasts, forgetRefresh } from './spa-nav-refresh'
import { settleMove } from './spa-nav-refresh-turn'
import { refreshAsked, type PageRequest } from './spa-nav-regions'
import { REVISIT_ATTRIBUTE, samePage, watchInteraction, type RevisitState } from './spa-nav-revisit'
import { followScroll, withFragmentOf } from './spa-nav-scroll'
import { drawnForSignedIn, watchSession } from './spa-nav-session-mark'
import { swapFetched } from './spa-nav-shells'
import type { SpaRegion } from './spa-nav-swap'
import type { NavigatedDetail } from '@/presentation/islands/runtime/event-bus'

/** The region an app page swaps, replaced as a node. */
const REGION: SpaRegion = { regionId: 'main-content', scope: 'app' }

/** Ask for a destination's partial; a static host's whole document is read as one. */
const request = (url: string, signal: AbortSignal, prefetch: boolean): Promise<FetchedPartial> =>
  fetchPartial(url, 'app', signal, { prefetch, adoptDocument: adoptAnswer })

/** The URL a page is known by: absolute, without its fragment. */
const keyOf = (url: string): string => {
  const parsed = new URL(url, window.location.href)
  parsed.hash = ''
  return parsed.href
}

/** The pages fetched ahead and the pages seen in this tab: one store, one way to empty it. */
const pages = createPageStore((url, signal) => request(url, signal, true))

// Once the reader may have changed, nothing fetched before is theirs to see:
// every kept page goes, none is fetched again, and the next navigation loads a
// full document (`spa-nav-account.ts`).
let accountChanged = false
let checkAccount = (): void => undefined

const forgetEverything = (): void => {
  accountChanged = true
  pages.clear()
}

// The browser session the store is filled under (`spa-nav-session-mark.ts`),
// set again by `start` from the mark the opening page names.
let session = watchSession(null)

/**
 * Whether nothing kept may be used any more: the reader may have changed, or
 * the browser holds another session than the store was filled under, or none
 * (a sign-in, a sign-out or an expiry this tab never heard of). Either empties
 * the store, and the next navigation loads a full document.
 */
const stale = (): boolean => {
  checkAccount()
  if (session.changed()) forgetEverything()
  return accountChanged
}

/**
 * Start the engine: watch for a change of reader over `sent`, the auth
 * requests the click interceptor records as they leave, and keep the region
 * of the page the document opened on, as the loader read it from the server
 * (`spa-nav-opening.ts`). The interceptor calls this once, as the engine
 * arrives and before it navigates or fetches ahead. Handed in, not imported:
 * importing the interceptor would split it into two chunks, a second script on
 * every page. A static host's page names no reader: the first answer is taken
 * to. A stamped page is its reader's only.
 */
export function start(sent: Set<string>): void {
  checkAccount = watchAccountChanges(forgetEverything, sent)
  const { mark, kept } = readOpening(REGION.regionId, takeOpening())
  session = watchSession(mark)
  if (stale() || kept === undefined) return
  const key = keyOf(window.location.href)
  const { answer, reader } = kept
  if (reader === undefined) pages.keepOpening(key, answer)
  else if (pages.noteReader(reader)) pages.keep(key, { ...answer, reader })
}

// A document the browser restores from its back-forward cache was frozen for an
// unknown time, in which a sign-in elsewhere, an expiry or a change of access
// could not be heard: nothing kept may be shown, the next navigation loads in full.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) forgetEverything()
})

// Every write the page makes may change what a kept page shows. A kept page's
// read set is not known to the engine yet, so any write drops every kept page,
// whatever tables the write names. Heard twice over: `sovrium:wrote`, raised by
// the browser's single write entry point (`runtime/apply-write-refresh.ts`) for
// each write it applies, and `sovrium:crud-success`, a write announced to it.
for (const type of ['sovrium:wrote', 'sovrium:crud-success']) {
  document.addEventListener(type, () => pages.clear())
}

// ─── Prefetch ───────────────────────────────────────────────────────────────

/** Fetch `url` ahead of the click, unless the reader or the operator asked to save data. */
export function prefetch(url: string): void {
  if (!stale() && prefetchAllowed()) pages.prefetch(keyOf(url))
}

// ─── Navigation ─────────────────────────────────────────────────────────────

/** The document on screen, so a history move of the fragment alone is told from a page move. */
let shown = keyOf(window.location.href)
let current: AbortController | undefined
let clearPending: (() => void) | undefined

const scroll = followScroll(() => shown)

/** Show the pending feedback from `askedAt`, unless the page has already arrived ahead of the click. */
const beginPending = (arrived: boolean, askedAt?: number): void => {
  clearPending?.()
  clearPending = arrived ? undefined : showPending(REGION.regionId, askedAt)
}

/** End the navigation `controller` and its pending feedback, unless a newer one took over. */
const endPending = (controller: AbortController): void => {
  if (current !== controller) return
  settleMove()
  clearPending?.()
  clearPending = undefined
}

/** Mark the region with how its revisit stands. */
const markRevisit = (state: RevisitState): void => {
  document.getElementById(REGION.regionId)?.setAttribute(REVISIT_ATTRIBUTE, state)
}

/**
 * Swap the answer in, push its address, put the page at its scroll (where it
 * was left on back and forward, the top otherwise) and announce the visit.
 * Anything that cannot be swapped loads in full. Returns whether it swapped.
 */
async function arrive(
  fetched: FetchedPartial,
  url: string,
  push: boolean,
  signal: AbortSignal
): Promise<boolean> {
  const outcome = await swapFetched(fetched, { url, region: REGION, context: CONTEXT, signal })
  if (signal.aborted) return false
  if (!outcome.swapped) {
    runFullNavigation(outcome.fallbackUrl, url)
    return false
  }
  // The page left is kept on the entry, so a page whose record is deleted can go back to it.
  const from = window.location.pathname + window.location.search
  const arrived = withFragmentOf(outcome.url, url)
  if (push) window.history.pushState({ sovriumSpa: true, from }, '', arrived)
  shown = keyOf(window.location.href)
  settleMove()
  dropCarriedToasts()
  scroll.arrive(push)
  // The event bus's `dispatch`, written out: importing it would share a module
  // with the client runtime (see `CONTEXT`).
  const detail: NavigatedDetail = { path: window.location.pathname }
  document.dispatchEvent(new CustomEvent('sovrium:navigated', { detail }))
  return true
}

/**
 * Whether an answer is for the reader the store knows, under the session the
 * store was filled under. When it names someone else, or another session,
 * everything kept is forgotten: the islands' answers were read before.
 */
const isForStore = (answer: PartialAnswer): boolean =>
  !session.names(answer.html) && pages.noteReader(answer.reader)

/** {@link isForStore}, and when it is not, the address loads in full. */
const forSameReader = (answer: PartialAnswer, url: string): boolean => {
  if (isForStore(answer)) return true
  forgetEverything()
  runFullNavigation(url, url)
  return false
}

/** A second read with no partial: only a visitor's page stays shown offline (`drawnForSignedIn`). */
const settleDeclined = (
  fresh: Extract<FetchedPartial, { readonly ok: false }>,
  target: { readonly url: string; readonly key: string; readonly kept: PartialAnswer },
  onScreen: boolean
): void => {
  if (fresh.refusal === 'offline' && !drawnForSignedIn(target.kept.reader)) {
    if (onScreen) markRevisit('kept')
    return
  }
  pages.forget(target.key)
  if (onScreen) runFullNavigation(fresh.fallbackUrl, target.url)
}

/**
 * Replace the page shown from memory with the fresh one, the reader kept where
 * she is: the swap moves the focus to the new region and the region to its
 * top, so the window's scroll, and a focus held outside the region, are put
 * back. Its islands start from what the page from memory just read (`reread`).
 */
async function replaceWithFresh(
  fresh: FetchedPartial,
  url: string,
  controller: AbortController
): Promise<void> {
  const scrolled = window.scrollY
  const focused = document.activeElement
  const outside = !document.getElementById(REGION.regionId)?.contains(focused)
  const target = { url, region: REGION, context: CONTEXT, signal: controller.signal, reread: false }
  const outcome = await swapFetched(fresh, target)
  if (outside && focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  window.scrollTo(window.scrollX, scrolled)
  if (outcome.swapped) markRevisit('swapped')
  else if (!controller.signal.aborted) runFullNavigation(url, url)
}

/**
 * Settle a revisit once its second read answered: the same page leaves the
 * nodes on screen untouched; a changed page replaces it while the reader has
 * not touched it, and waits for her next visit once she has; an answer that is
 * not a partial loads the address in full, the server's current answer
 * winning. A page no longer on screen only keeps the answer for next time.
 */
async function settleRevisit(
  fresh: FetchedPartial,
  kept: PartialAnswer,
  target: { readonly url: string; readonly key: string; readonly touched: boolean },
  controller: AbortController
): Promise<void> {
  const onScreen = current === controller && shown === target.key
  if (!fresh.ok) return settleDeclined(fresh, { ...target, kept }, onScreen)
  if (!onScreen) {
    // Someone else now: what is on screen, and the islands' answers, were read
    // for the reader before, so the next navigation loads in full.
    if (isForStore(fresh.answer)) pages.keep(target.key, fresh.answer)
    else forgetEverything()
    return
  }
  if (!forSameReader(fresh.answer, target.url)) return
  pages.keep(target.key, fresh.answer)
  if (samePage(kept.html, fresh.answer.html)) return markRevisit('unchanged')
  if (target.touched) return markRevisit('kept')
  await replaceWithFresh(fresh, target.url, controller)
}

/**
 * Show a page seen in this tab at once, from memory, then read it again behind
 * it: `again` is the answer fetched ahead when one is on its way, else a new
 * read. The second read is not cancelled by a move elsewhere: its answer is
 * then kept for the next visit.
 */
async function revisit(
  kept: PartialAnswer,
  again: Promise<FetchedPartial> | undefined,
  target: { readonly url: string; readonly key: string; readonly push: boolean },
  controller: AbortController
): Promise<void> {
  beginPending(true)
  const fresh = again ?? request(target.url, new AbortController().signal, false)
  const ok: FetchedPartial = { ok: true, answer: kept }
  if (!(await arrive(ok, target.url, target.push, controller.signal))) return
  markRevisit('pending')
  const watch = watchInteraction(REGION.regionId)
  const answered = await wholeAnswer(fresh)
  watch.stop()
  const { url, key } = target
  await settleRevisit(answered, kept, { url, key, touched: watch.touched() }, controller)
}

/**
 * A first visit: the answer fetched ahead when there is one (no feedback once
 * it has arrived), else a request under the pending feedback, counted from
 * `askedAt`. The page swapped in is kept as seen.
 */
async function visit(
  {
    url,
    push,
    askedAt,
  }: { readonly url: string; readonly push: boolean; readonly askedAt?: number },
  ahead: { readonly answer: Promise<FetchedPartial> | undefined; readonly arrived: boolean },
  controller: AbortController
): Promise<void> {
  beginPending(ahead.arrived, askedAt)
  const fetched = await (ahead.answer ?? request(url, controller.signal, false))
  if (controller.signal.aborted) return
  if (fetched.ok && !forSameReader(fetched.answer, url)) return
  if ((await arrive(fetched, url, push, controller.signal)) && fetched.ok) {
    void followParts(fetched.answer, pages, shown)
  }
}

/** Cancel the navigation under way and take over; a link notes where the page it leaves was scrolled. */
const takeOver = (push: boolean): AbortController => {
  current?.abort()
  const controller = new AbortController()
  current = controller
  forgetRefresh()
  scroll.leave(push)
  return controller
}

/**
 * Move to `url` in place: swap, then push the address (unless the move came
 * from the history itself), then announce it. A page seen in this tab is shown
 * at once from memory and read again behind; a page fetched ahead is swapped
 * in from its answer; anything else is asked for, under the pending feedback.
 * Anything that cannot be swapped (an error, a redirect, an answer that is not
 * a partial) loads in full.
 *
 * `askedAt` is when the reader asked (`performance.now()` at the click), so the
 * pending feedback counts from there and not from the engine's arrival.
 *
 * `sovrium:navigated` fires AFTER `pushState`: `window.location` names the new path by then.
 */
export async function navigate(url: string, push: boolean, askedAt?: number): Promise<void> {
  // First, before anything kept is looked at: the page seen, the page fetched
  // ahead, back and forward all go through here.
  if (stale()) {
    runFullNavigation(url, url)
    return
  }
  const controller = takeOver(push)
  const key = keyOf(url)
  shown = key
  const arrived = pages.hasArrived(key)
  const answer = pages.take(key)
  const kept = arrived ? undefined : pages.seen(key)
  try {
    await (kept === undefined
      ? visit(
          { url, push, ...(askedAt !== undefined && { askedAt }) },
          { answer, arrived },
          controller
        )
      : revisit(kept, answer, { url, key, push }, controller))
  } catch {
    // A swap that threw (an island chunk a newer release replaced, among
    // others) leaves the reader where the link points, by a full load.
    if (!controller.signal.aborted) runFullNavigation(url, url)
  } finally {
    endPending(controller)
    if (current === controller) scroll.settle()
  }
}

/**
 * Answer a request the interceptor claimed: move to `url` in place or, naming
 * none, draw the page on screen again in place (`reload: true`, or a write its
 * own record shows) under the store's rules (`spa-nav-refresh.ts`). `quiet`
 * leaves the page as it is when it cannot be read; otherwise it loads again.
 */
export const go = (request: PageRequest, askedAt: number): Promise<void> =>
  request.url !== undefined
    ? navigate(request.url, true, askedAt)
    : refreshAsked(CONTEXT, request, {
        stale,
        names: (html) => session.names(html),
        store: pages,
        forgetEverything,
      })

// ─── Back and forward ───────────────────────────────────────────────────────
//
// A FRAGMENT CHANGE IS NOT A NAVIGATION: following an in-page `#anchor` fires
// `popstate` too, and re-fetching the page the reader is on would undo the
// scroll the browser just performed. Only a move to another document swaps.
window.addEventListener('popstate', () => {
  const target = keyOf(window.location.href)
  if (target === shown) return
  void navigate(window.location.href, false)
})
