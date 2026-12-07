/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Draw the page the reader is on again, in place: the
 * answer to `reload: true`, and to a write the page's own record shows.
 *
 * The page is read again as a document, with the reader's cookies and past
 * every cache, and its main region, its shell regions (the banner and footer
 * drawn outside the main region) and its title replace the ones on screen.
 * Unlike a navigation, a refresh keeps the reader where they were: the scroll
 * position stays, and the focus goes back to the same element of the new
 * region.
 *
 * Nothing someone is typing is ever erased. A region whose fields hold unsaved
 * input waits, marked `data-refresh-deferred="true"`, until that input is
 * saved or put back; a region whose text field holds the focus waits until the
 * focus leaves it. The page read last is the one drawn then.
 *
 * The document is loaded again instead when the page cannot be read (the
 * request fails, or the page moved elsewhere), when the write changed the
 * reader's language, which the regions outside the page body show too, and
 * whenever the pages the tab keeps may no longer be used: the browser holds
 * another session than they were kept under, or the page read again names
 * another session or another reader (`spa-nav-session-mark.ts`). Then every
 * page kept is forgotten first.
 *
 * A refresh follows a write, so it also forgets every page the tab keeps: none
 * was read since. The page read again is kept in their place, as a page seen,
 * unless its answer says no cache may store it or a write came while it was
 * being read.
 */

import { runInjectedScripts } from '@/presentation/islands/runtime/injected-scripts'
import { keepFocus } from './spa-nav-focus'
import { runFullNavigation } from './spa-nav-leave'
import { readOpening } from './spa-nav-opening'
import { noteMove, refreshTurn, stillOn, type RefreshTurn } from './spa-nav-refresh-turn'
import type { PageStore } from './spa-nav-page-store'
import type { SwapContext, SwapIslands } from './spa-nav-swap'
import type { NavigatedDetail } from '@/presentation/islands/runtime/event-bus'

const REGION_ID = 'main-content'

/** The page's shell regions, drawn outside its main region (`render/page/page-main.tsx`). */
const SHELL = '[data-page-banner],[data-page-footer]'

export const DEFERRED = 'data-refresh-deferred'

/** A field whose value someone types, as opposed to a button or a box to tick. */
const TEXT_ENTRY =
  'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,select,[contenteditable="true"],[contenteditable=""]'

/** This page read again: the document, and whether its answer said no cache may store it. */
interface Read {
  readonly page: Document
  readonly noStore: boolean
}

/** Read this page again, as a document, or `undefined` when it cannot be had here. */
async function readPage(): Promise<Read | undefined> {
  try {
    const response = await fetch(window.location.href, {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'text/html' },
    })
    if (!response.ok || response.redirected) return undefined
    // SECURITY: the page is server-rendered through the same trusted pipeline
    // as the document on screen. `DOMParser` builds it inert: nothing in it
    // runs until `runInjectedScripts` brings the region's own scripts to life.
    const page = new DOMParser().parseFromString(await response.text(), 'text/html')
    return { page, noStore: /no-store/i.test(response.headers.get('Cache-Control') ?? '') }
  } catch {
    return undefined
  }
}

/**
 * Whether a field outside any island holds a value other than the one it was
 * drawn with, in a form not saved since (`data-saved`, set once its form's
 * send was accepted: what it holds is what the server has).
 */
function changed(field: Element): boolean {
  if (field.closest('[data-island],form[data-saved]') !== null) return false
  if (field instanceof HTMLSelectElement) {
    return [...field.options].some((option) => option.selected !== option.defaultSelected)
  }
  if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) {
    return field.checked !== field.defaultChecked
  }
  return (
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    field.type !== 'hidden' &&
    field.value !== field.defaultValue
  )
}

/**
 * Whether `region` holds what a refresh must not erase: unsaved input (an
 * island form says so with `data-unsaved`, unless its save was just accepted,
 * `data-saved`), the focus in a text field, or a destructive question the
 * reader has open (a confirm gate).
 */
export function held(region: Element): boolean {
  const active = document.activeElement
  const typing = active?.matches(TEXT_ENTRY) === true && active.closest('form[data-saved]') === null
  if (active !== null && region.contains(active) && typing) return true
  return (
    region.querySelector('[data-unsaved="true"]:not([data-saved])') !== null ||
    region.querySelector('[data-confirm-dialog]') !== null ||
    [...region.querySelectorAll('input,textarea,select')].some(changed)
  )
}

/** What a replacement runs with: the loaders, the island runtime, and whether islands read again. */
interface Drawing {
  readonly context: SwapContext
  readonly islands: SwapIslands | undefined
  readonly reread?: boolean
}

/** Replace `live` with `fresh`, the islands of the one unmounted and of the other mounted. */
export async function replace(
  live: HTMLElement,
  fresh: HTMLElement,
  { context, islands, reread = false }: Drawing
): Promise<HTMLElement> {
  // Parsed with scripting off, a `<noscript>` would come out as live markup.
  fresh.querySelectorAll('noscript').forEach((fallback) => fallback.remove())
  islands?.unmountIslandsWithin(live)
  // Explicitly asked for (`reload: true`): what the islands held is read again too.
  if (reread) islands?.staleInactivePageQueries()
  live.replaceWith(fresh)
  await islands?.preloadIslandsWithin(fresh)
  islands?.mountIslandsWithin(fresh)
  runInjectedScripts(fresh)
  context.fillSession(fresh)
  return fresh
}

/** The page read last while a region waited, and the call that stops waiting. */
const waiting: { page?: Document | undefined; stop?: (() => void) | undefined } = {}

/** The refresh in flight, settled either way, while it reads and draws. */
let running: Promise<void> | undefined

/** The one refresh asked while another was in flight: every later ask joins it. */
let queued: { quiet: boolean; done?: Promise<void> } | undefined

/**
 * How many refreshes have started: only the latest one's page is drawn. Two
 * writes close together ask for two refreshes, and their answers may arrive
 * in either order: the page read first, before the second write, never
 * replaces the one read after it.
 */
let refreshes = 0

/** Stop waiting to draw the page again: a navigation took the reader elsewhere. */
export function forgetRefresh(): void {
  waiting.stop?.()
  waiting.page = undefined
  queued = undefined
  noteMove()
}

/** The shell regions of `page` in place of the ones on screen, each but one someone is typing in. */
async function replaceShells(
  page: Document,
  context: SwapContext,
  islands: SwapIslands | undefined
): Promise<void> {
  const shells = [...document.querySelectorAll<HTMLElement>(SHELL)]
  const fresh = [...page.querySelectorAll<HTMLElement>(SHELL)]
  if (shells.length !== fresh.length) return
  await Promise.all(
    shells.map((shell, index) => {
      const next = fresh[index]
      return next === undefined || held(shell)
        ? undefined
        : replace(shell, next, { context, islands })
    })
  )
}

/**
 * Draw `page`, read at `turn`, in place of the page on screen, keeping the
 * scroll and the focus: unless the reader moved on meanwhile, so a page read
 * for the address left is never drawn under the one arrived at.
 */
async function draw(
  page: Document,
  context: SwapContext,
  { reread, turn }: { readonly reread: boolean; readonly turn: RefreshTurn }
): Promise<void> {
  waiting.stop?.()
  waiting.page = undefined
  const live = document.getElementById(REGION_ID)
  const fresh = page.getElementById(REGION_ID)
  if (live === null || fresh === null || !stillOn(turn)) return
  const { scrollX, scrollY } = window
  const refocus = keepFocus(live)
  const islands = await context.islands(fresh)
  if (!live.isConnected || !stillOn(turn)) return
  refocus(await replace(live, fresh, { context, islands, reread }))
  await replaceShells(page, context, islands)
  if (page.title !== '') document.title = page.title
  window.scrollTo(scrollX, scrollY)
  requestAnimationFrame(() => window.scrollTo(scrollX, scrollY))
  dropCarriedToasts()
  // The page's chrome and runtimes hear that the page they follow was drawn again.
  const detail: NavigatedDetail = { path: window.location.pathname }
  document.dispatchEvent(new CustomEvent('sovrium:navigated', { detail }))
}

/**
 * The toasts kept for the next document load (`design/carried-toast.ts`, and
 * an endpoint form's reload, `runtime/endpoint-form-runtime.ts`): the page was
 * drawn in place and showed them already, so none is shown again later.
 */
export function dropCarriedToasts(): void {
  try {
    window.sessionStorage.removeItem('sovrium:flash-toast')
    window.sessionStorage.removeItem('sovrium:reload-toast')
  } catch {
    // Storage refused: nothing was kept.
  }
}

/** Wait to draw the page until `region` no longer holds unsaved input or the focus of a field. */
function waitFor(
  region: HTMLElement,
  context: SwapContext,
  drawing: { readonly reread: boolean; readonly turn: RefreshTurn }
): void {
  region.setAttribute(DEFERRED, 'true')
  if (waiting.stop !== undefined) return
  const types = ['input', 'change', 'focusout'] as const
  const check = (): void =>
    void setTimeout(() => {
      const { page } = waiting
      if (page !== undefined && region.isConnected && !held(region))
        void draw(page, context, drawing)
    }, 0)
  types.forEach((type) => region.addEventListener(type, check))
  waiting.stop = () => {
    types.forEach((type) => region.removeEventListener(type, check))
    region.removeAttribute(DEFERRED)
    waiting.stop = undefined
  }
}

/** The pages the tab keeps, as a refresh must treat them (`spa-nav-engine.ts`). */
export interface KeptPages {
  /** Whether nothing kept may be used: the browser holds another session, or the reader changed. */
  readonly stale: () => boolean
  /** Whether a region's markup names another session than the one the pages were kept under. */
  readonly names: (html: string) => boolean
  readonly store: PageStore
  /** Forget every page kept, and that any is usable: the next navigation loads in full. */
  readonly forgetEverything: () => void
}

/** Whether a region read again names another session, or another reader, than the pages kept. */
const foreign = (html: string, reader: string | undefined, kept: KeptPages): boolean =>
  kept.names(html) || (reader !== undefined && !kept.store.noteReader(reader))

/**
 * Take the page read again for the one at `key`: `false`, having forgotten
 * every page kept, when it was drawn under another session or for another
 * reader; else it is kept as the page seen there, unless no cache may store
 * it, or `emptied` (the store was emptied while it was read: a write came).
 */
function take(read: Read, key: string, kept: KeptPages, emptied: boolean): boolean {
  const html = read.page.getElementById(REGION_ID)?.outerHTML ?? ''
  const opened = readOpening(REGION_ID, html, read.page).kept
  if (foreign(html, opened?.reader, kept)) {
    kept.forgetEverything()
    return false
  }
  if (opened === undefined || read.noStore || emptied) return true
  const { answer, reader } = opened
  if (reader === undefined) kept.store.keepOpening(key, answer)
  else kept.store.keep(key, { ...answer, reader })
  return true
}

/** Forget every page kept when `read` names another session or reader than they were kept for. */
function dropIfForeign(read: Read, kept: KeptPages): void {
  const html = read.page.getElementById(REGION_ID)?.outerHTML ?? ''
  if (foreign(html, readOpening(REGION_ID, html, read.page).kept?.reader, kept)) {
    kept.forgetEverything()
  }
}

/**
 * Read this page again for a refresh, or `undefined` when its read is no
 * longer the page to draw: the reader moved on meanwhile, or a newer refresh
 * asked for the page again. A read a newer refresh took over is not drawn, but
 * a page drawn for another reader still means nothing kept may be used.
 */
async function readLatest(
  kept: KeptPages,
  at: RefreshTurn
): Promise<{ readonly read: Read | undefined } | undefined> {
  refreshes += 1
  const turn = refreshes
  const read = await readPage()
  if (!stillOn(at)) return undefined
  if (turn === refreshes) return { read }
  if (read !== undefined) dropIfForeign(read, kept)
  return undefined
}

/** Whether `read` can be drawn in place: it holds a main region, in the language on screen. */
const drawable = (read: Read | undefined): read is Read =>
  read !== undefined &&
  read.page.getElementById(REGION_ID) !== null &&
  read.page.documentElement.lang === document.documentElement.lang

/**
 * Draw the page again in place. `quiet`: a refresh a write asked for, which
 * leaves the page as it is when it cannot be made; otherwise (`reload: true`)
 * the document is loaded again then. `kept` are the pages the tab keeps: a
 * refresh empties them first, and loads the document whenever they may not be
 * used, before reading anything and again once the page is read.
 *
 * Writes close together ask one refresh each: those asked while one is in
 * flight are merged into ONE more, read once that one has settled, so a burst
 * of writes costs at most two reads of the page. A navigation drops the one
 * waiting: the page moved to is read by the move itself.
 */
export function refreshPage(context: SwapContext, quiet: boolean, kept: KeptPages): Promise<void> {
  const inFlight = running
  // A navigation under way reads the page it moves to: nothing is read for the page it leaves.
  if (refreshTurn() === undefined) return Promise.resolve()
  if (inFlight === undefined) return begin(context, quiet, kept)
  if (queued !== undefined) {
    queued.quiet = queued.quiet && quiet
    return queued.done ?? Promise.resolve()
  }
  const next: { quiet: boolean; done?: Promise<void> } = { quiet }
  queued = next
  next.done = inFlight.then(() => {
    if (queued !== next) return undefined
    queued = undefined
    return begin(context, next.quiet, kept)
  })
  return next.done
}

/** Start a refresh, as the one in flight until it settles. */
function begin(context: SwapContext, quiet: boolean, kept: KeptPages): Promise<void> {
  const run = refreshOnce(context, quiet, kept)
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  running = settled
  void settled.then(() => {
    if (running === settled) running = undefined
  })
  return run
}

/** One refresh: read the page on screen again and draw it, unless the reader moved on meanwhile. */
async function refreshOnce(context: SwapContext, quiet: boolean, kept: KeptPages): Promise<void> {
  // A navigation under way reads the page it moves to: nothing here is read for the page it leaves.
  const turn = refreshTurn()
  if (turn === undefined) return
  const { here } = turn
  if (kept.stale()) return runFullNavigation(here, here)
  kept.store.clear()
  const clears = kept.store.clears()
  const latest = await readLatest(kept, turn)
  if (latest === undefined) return
  const { read } = latest
  const region = document.getElementById(REGION_ID)
  if (region === null || !drawable(read)) {
    if (!quiet) runFullNavigation(here, here)
    return
  }
  const key = new URL(here)
  key.hash = ''
  if (kept.stale() || !take(read, key.href, kept, kept.store.clears() !== clears)) {
    return runFullNavigation(here, here)
  }
  const { page } = read
  waiting.page = page
  if (held(region)) waitFor(region, context, { reread: !quiet, turn })
  else await draw(page, context, { reread: !quiet, turn })
}
