/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * After a write, draw again only the parts of the page that read what was
 * written.
 *
 * A page marks each part the server draws from a read with an id
 * (`data-sovrium-region`). Which tables a part reads is the server's to know:
 * the page sends ONE request to its own address naming the tables the write's
 * answer said it changed, and the server answers the parts of that page reading
 * them, drawn for the same reader. Each is put in the place of the one on
 * screen.
 *
 * Nothing someone is typing is erased, by the rule the whole page's refresh
 * applies (`spa-nav-refresh.ts`), here per part: a part holding unsaved input
 * waits, marked `data-refresh-deferred="true"`, until that input is saved or
 * put back; a part whose text field holds the focus waits until the focus
 * leaves it. Any other focus goes back to the same element of the part drawn.
 * The scroll position stays.
 *
 * A page drawing no such part sends nothing. A page whose own record the write
 * changed (`data-reads` on its main region) is drawn again whole instead, and
 * so is the page whenever its parts cannot be had alone: the request fails or
 * is refused, the answer names a part the page no longer draws, or the write's
 * answer could not name every table. An answer drawn for another reader, or
 * under another session, is never put on screen: everything kept is forgotten
 * and the address is loaded as a document.
 */

import { redrawAnswerDrawn } from '@/presentation/islands/runtime/apply-write-answer-drawn'
import { keepFocus } from './spa-nav-focus'
import { runFullNavigation } from './spa-nav-leave'
import { DEFERRED, held, refreshPage, replace, type KeptPages } from './spa-nav-refresh'
import { refreshTurn, stillOn, type RefreshTurn } from './spa-nav-refresh-turn'
import { MARK_STAMP } from './spa-nav-session-mark'
import type { SwapContext } from './spa-nav-swap'

const REGION = 'data-sovrium-region'

/** An element that keeps the page's own record as it stands, drawn by the server (`spreadsheet-component.tsx`). */
const HOLDS_RECORD = '[data-holds-record]'

/** How many tables one request may name; past it the page is drawn again whole. */
const MAX_TABLES = 20

/** What a write changed, as the page's write entry point hands it over (`apply-write-refresh.ts`). */
export interface Wrote {
  /** Each table written, with the records when the write's answer named them. */
  readonly tables: readonly {
    readonly table: string
    readonly ids?: readonly string[] | undefined
  }[]
  /** A delete: a page whose own record is gone moves away, it is not drawn again. */
  readonly deleted?: boolean | undefined
  /** The write's answer could not name every table it changed. */
  readonly incomplete?: boolean | undefined
}

/**
 * What the page's navigation is asked: a move to `url`; this page drawn again
 * in place (no `url`); or, after a write, the parts of it reading what was
 * written. A write reaches it two ways: handed over by the write entry point
 * (`wrote`), or as the announcement of a page action's write
 * (`sovrium:crud-success`: its receipt, or the table it names).
 */
export interface PageRequest {
  readonly url?: string | undefined
  readonly quiet?: boolean | undefined
  readonly wrote?: Wrote | undefined
  readonly receipt?: string | undefined
  readonly table?: string | undefined
  readonly operation?: string | undefined
  readonly recordId?: string | undefined
}

/**
 * The tables a receipt names (`X-Sovrium-Wrote`), and whether it could name
 * them all. A receipt that lists none (an accepted write whose answer said
 * nothing of what it changed is announced as `{}`, `runtime/write-sent.ts`)
 * names no table.
 */
function receiptOf(header: string): Wrote | undefined {
  try {
    const { tables = [], incomplete } = JSON.parse(header) as {
      readonly tables?: readonly { readonly table?: unknown }[]
      readonly incomplete?: unknown
    }
    if (!Array.isArray(tables)) return undefined
    return {
      tables: tables.flatMap(({ table }) => (typeof table === 'string' ? [{ table }] : [])),
      incomplete: incomplete === true,
    }
  } catch {
    return undefined
  }
}

/** How long a write handed over by the write entry point keeps its own announcement from being heard again. */
const TOLD_MS = 5000

/** The writes the write entry point handed over lately, by table and by record. */
const told = new Map<string, number>()

const toldKey = (table: string, id: string | undefined): string =>
  `${table.toLowerCase()}\u0000${id ?? ''}`

/**
 * The write a request tells of, or `undefined` for a request telling of none:
 * a refresh someone asked for, or the announcement of a write the write entry point handed over a
 * moment ago (an island that saves through it and then announces the save).
 */
export function wroteOf(request: PageRequest, now = Date.now()): Wrote | undefined {
  const { wrote } = request
  if (wrote !== undefined) {
    wrote.tables.forEach(({ table, ids }) =>
      [undefined, ...(ids ?? [])].forEach((id) => told.set(toldKey(table, id), now))
    )
    return wrote
  }
  const deleted = request.operation === 'delete'
  const named = request.receipt === undefined ? undefined : receiptOf(request.receipt)
  if (named !== undefined) return { ...named, deleted }
  const { table } = request
  if (table === undefined) return undefined
  const at = told.get(toldKey(table, request.recordId))
  return at !== undefined && now - at < TOLD_MS ? undefined : { tables: [{ table }], deleted }
}

/** Whether a request is the announcement of a write, as opposed to a refresh someone asked for. */
const tellsOfWrite = (request: PageRequest): boolean =>
  request.wrote !== undefined || request.receipt !== undefined || request.table !== undefined

/**
 * Whether the page's own record, drawn in its main region, is one `wrote`
 * changed, or may be: a write to its table that names the records it changed
 * concerns the page only when its record is among them (the server stamps that
 * record's id as `data-record`); one that names none concerns every record of
 * the table, and a write that names no table and could not name every one it
 * changed (a person's account, shown on any table holding a person) concerns
 * every record. A page whose main region holds an element that keeps the record
 * as it stands (`data-holds-record`: a spreadsheet, which saves as the reader
 * types) is never drawn again for it: that would mount the element afresh,
 * closing what it has open and dropping a change it has not sent yet. The
 * element shows the change itself, and the parts reading the table still do.
 */
export function ownRecordWritten(
  wrote: Wrote,
  main = document.getElementById('main-content')
): boolean {
  const drawn = main?.getAttribute('data-reads')
  if (!drawn || wrote.deleted === true || main?.querySelector(HOLDS_RECORD)) return false
  if (wrote.tables.length === 0) return wrote.incomplete === true
  const reads = new Set(drawn.toLowerCase().split(','))
  const record = main?.getAttribute('data-record') ?? ''
  return wrote.tables.some(
    ({ table, ids }) =>
      reads.has(table.toLowerCase()) && (ids === undefined || record === '' || ids.includes(record))
  )
}

/** The parts waiting to be drawn: the element that waits, the one read last for it, and the call that stops waiting. */
const waiting = new Map<
  string,
  { fresh: HTMLElement; readonly live: HTMLElement; readonly stop: () => void }
>()

/** How many requests have left: a part is never drawn from an answer older than the one it shows. */
let turns = 0
const drawnAt = new Map<string, number>()

/** What says the reader moved the page herself: a wheel, a touch, a key. */
const READER_MOVES = ['wheel', 'touchmove', 'keydown'] as const

/**
 * `fresh` in the place of `live`, the focus put back and the scroll kept; for
 * a part that is itself an island's host, again once that island has drawn
 * itself (`data-island-ready`), when its mount took the focus away, unless the
 * reader has moved the page since. Any other part is not watched at all.
 */
async function swap(live: HTMLElement, fresh: HTMLElement, context: SwapContext): Promise<void> {
  const { scrollX, scrollY } = window
  const refocus = keepFocus(live)
  const islands = await context.islands(fresh)
  if (!live.isConnected) return
  const kept = (): void => {
    refocus(fresh)
    window.scrollTo(scrollX, scrollY)
  }
  await replace(live, fresh, { context, islands })
  kept()
  if (!fresh.hasAttribute('data-island')) return
  let moved = false
  const move = (): void => {
    moved = true
  }
  READER_MOVES.forEach((type) => window.addEventListener(type, move, { passive: true, once: true }))
  // Only ever set, once, when the island has drawn itself (`island-ready-signal.tsx`).
  const drawn = new MutationObserver(() => {
    drawn.disconnect()
    READER_MOVES.forEach((type) => window.removeEventListener(type, move))
    if (!moved && document.activeElement === document.body) kept()
  })
  drawn.observe(fresh, { attributeFilter: ['data-island-ready'] })
}

/**
 * Keep `fresh` until `live` no longer holds unsaved input, the focus of a field
 * or an open confirmation: a question closing is no input event, so a change to
 * what `live` holds asks again too.
 */
function waitFor(id: string, live: HTMLElement, fresh: HTMLElement, context: SwapContext): void {
  const already = waiting.get(id)
  if (already?.live === live) {
    already.fresh = fresh
    return
  }
  // The element that waited was drawn again by something else: its wait is over.
  already?.stop()
  const types = ['input', 'change', 'focusout'] as const
  const check = (): void =>
    void setTimeout(() => {
      const entry = waiting.get(id)
      if (entry === undefined || held(live)) return
      entry.stop()
      if (live.isConnected) void swap(live, entry.fresh, context)
    }, 0)
  live.setAttribute(DEFERRED, 'true')
  types.forEach((type) => live.addEventListener(type, check))
  const closed = new MutationObserver(check)
  closed.observe(live, { childList: true, subtree: true })
  waiting.set(id, {
    fresh,
    live,
    stop: () => {
      types.forEach((type) => live.removeEventListener(type, check))
      closed.disconnect()
      live.removeAttribute(DEFERRED)
      waiting.delete(id)
    },
  })
}

/** The part of the page on screen carrying `id`. An id is 16 base64url characters. */
const liveRegion = (id: string): HTMLElement | null =>
  /^[\w-]+$/.test(id) ? document.querySelector<HTMLElement>(`[${REGION}="${id}"]`) : null

/** The parts an answer holds, parsed inert: nothing in them runs until one is placed. */
function regionsIn(html: string): readonly HTMLElement[] {
  const template = document.createElement('template')
  // SECURITY: the answer is drawn by the same trusted page pipeline as the
  // document on screen, for the same reader — not user input.
  template.innerHTML = html
  return [...template.content.children].filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && element.hasAttribute(REGION)
  )
}

/**
 * Put each part of `html` in its place, or keep it until its place is free.
 * `false` when one of them has no place on the page on screen.
 */
function place(html: string, turn: number, context: SwapContext): boolean {
  const fresh = regionsIn(html).map((element) => {
    const id = element.getAttribute(REGION) ?? ''
    return { id, element, live: liveRegion(id) }
  })
  if (fresh.some(({ live }) => live === null)) return false
  fresh.forEach(({ id, element, live }) => {
    if (live === null || (drawnAt.get(id) ?? 0) > turn) return
    drawnAt.set(id, turn)
    if (waiting.get(id)?.live === live || held(live)) return waitFor(id, live, element, context)
    waiting.get(id)?.stop()
    void swap(live, element, context)
  })
  return true
}

/** Whether an answer was drawn under another session, or for another reader, than the pages kept. */
const foreign = (response: Response, kept: KeptPages): boolean => {
  const mark = response.headers.get('X-Sovrium-Session-Mark')
  const reader = response.headers.get('X-Sovrium-Reader')
  return (
    (mark !== null && /^[\w-]*$/.test(mark) && kept.names(`<i ${MARK_STAMP}="${mark}">`)) ||
    (reader !== null && !kept.store.noteReader(reader))
  )
}

/** What an answer to a regions request is: the parts to place, nothing to place, or no such answer. */
type Answered = 'whole' | 'foreign' | 'nothing' | 'parts'

/** How the answer to a regions request is taken, before its body is read. */
function answered(response: Response | undefined, kept: KeptPages): Answered {
  if (response === undefined || !response.ok || response.redirected) return 'whole'
  if (response.headers.get('X-Sovrium-Partial') !== 'regions') return 'whole'
  if (kept.stale() || foreign(response, kept)) return 'foreign'
  if (response.headers.has('X-Sovrium-Regions-Missing')) return 'whole'
  return response.status === 204 ? 'nothing' : 'parts'
}

/** Ask the page at `here` for its parts reading `tables`; `undefined` when the request failed. */
const askRegions = (here: string, tables: readonly string[]): Promise<Response | undefined> =>
  fetch(here, {
    credentials: 'include',
    cache: 'no-store',
    headers: { 'X-Sovrium-Partial': 'regions', 'X-Sovrium-Tables': tables.join(',') },
  }).catch(() => undefined)

/**
 * Put the parts an answer holds in place: `false` when the page must be drawn
 * again whole instead. Nothing is placed once the reader moved on.
 */
async function placeAnswer(
  response: Response | undefined,
  taken: Answered,
  { at, turn }: { readonly at: RefreshTurn; readonly turn: number },
  context: SwapContext
): Promise<boolean> {
  if (taken === 'nothing') return true
  if (taken !== 'parts') return false
  const html = (await response?.text()) ?? ''
  return !stillOn(at) || place(html, turn, context)
}

/** Ask this page for its parts reading `tables`, and draw them. */
async function refreshRegions(
  tables: readonly string[],
  context: SwapContext,
  kept: KeptPages
): Promise<void> {
  // A navigation under way reads the page it moves to.
  const at = refreshTurn()
  if (at === undefined) return
  const { here } = at
  if (kept.stale()) return runFullNavigation(here, here)
  // Every page kept was read before the write.
  kept.store.clear()
  turns += 1
  const turn = turns
  const response = await askRegions(here, tables)
  // The reader moved on while the page was asked: the answer is of a page no longer shown.
  if (!stillOn(at)) return
  const taken = answered(response, kept)
  if (taken === 'foreign') {
    kept.forgetEverything()
    return runFullNavigation(here, here)
  }
  if (!(await placeAnswer(response, taken, { at, turn }, context))) {
    await refreshPage(context, true, kept)
  }
}

/**
 * After a write that names no table: the browser is never told what a part
 * reads, so every part the server drew from a read is drawn again, from one
 * read of the page, each left as it stands while it holds an island, an open
 * question, an action's message or something typed
 * (`runtime/apply-write-answer-drawn.ts`). Done here, by the navigation every
 * write is announced or handed to, so that a page holding no island, which
 * loads no write runtime, is refreshed like any other.
 */
async function refreshUnnamed(kept: KeptPages): Promise<void> {
  const here = window.location.href
  if (kept.stale()) return runFullNavigation(here, here)
  return redrawAnswerDrawn(undefined, true)
}

/**
 * Answer a request naming no address (`spa-nav-engine.ts`): this page drawn
 * again in place, or, when it tells of a write, only what that write concerns
 * of what the server drew.
 */
export function refreshAsked(
  context: SwapContext,
  request: PageRequest,
  kept: KeptPages
): Promise<void> {
  const wrote = wroteOf(request)
  if (wrote === undefined) {
    // An announced write whose own list of elements reads again asks nothing more here.
    return tellsOfWrite(request)
      ? Promise.resolve()
      : refreshPage(context, request.quiet === true, kept)
  }
  if (ownRecordWritten(wrote)) return refreshPage(context, true, kept)
  if (document.querySelector(`[${REGION}]`) === null) return Promise.resolve()
  if (wrote.tables.length === 0) return refreshUnnamed(kept)
  const tables = [...new Set(wrote.tables.map(({ table }) => table))]
  return wrote.incomplete === true || tables.length > MAX_TABLES
    ? refreshPage(context, true, kept)
    : refreshRegions(tables, context, kept)
}
