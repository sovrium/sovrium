/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { subscribe } from './event-bus'

/**
 * The key of the GET of `address`: its path, then its query parameters sorted
 * by name (a repeated one keeps its order). The server keys the page's data
 * block the same way (`domain/models/api/tables/read-key.ts`).
 */
export const readKeyOfAddress = (address: string): string => {
  const url = new URL(address, location.origin)
  const sorted = [...url.searchParams].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const search = new URLSearchParams(sorted).toString()
  return search === '' ? url.pathname : `${url.pathname}?${search}`
}

/**
 * The answers the server drew the page with, for the islands to start from:
 * the page's data block,
 * `script#sovrium-page-data`, read once per block (a navigation swaps in the
 * destination's), each answer looked up by the key of the GET an island would
 * send (`domain/models/api/tables/read-key.ts`).
 *
 * An island seeds its query from its own key's entry, which fills the shared
 * query client with no request at mount; an island whose key is missing reads
 * for itself. The block stops seeding the moment this page sends a write or is
 * told to read again (`sovrium:refetch`), and after the query client's stale
 * time, so a seeded answer is never older than what a read would have shown.
 */

/** What `page-write-state.ts` keeps under the global key `name`, read without loading it. */
const shared = <T>(name: string): T | undefined =>
  (globalThis as typeof globalThis & Record<symbol, T | undefined>)[Symbol.for(name)]

/**
 * How many writes this page has sent: the size of the page's own mutation ids,
 * kept by `page-write-state.ts` under a global key. Read through that key, not
 * imported, so every island reading through this module does not load the
 * write runtime's state module with it.
 */
const ownWriteCount = (): number =>
  shared<ReadonlyMap<string, unknown>>('sovrium-own-writes')?.size ?? 0

const BLOCK_ID = 'sovrium-page-data'

/** How long after it is read a block still seeds an island: the query client's stale time. */
const SEED_FRESH_MS = 60_000

/** One answer of the block: the status and the body its GET answers. */
export interface SeededAnswer {
  readonly status: number
  readonly body: unknown
  /** When the block was read: the answer's age for the query client. */
  readonly at: number
}

interface BlockState {
  readonly element: Element | null
  readonly answers: ReadonlyMap<string, { readonly status: number; readonly body: unknown }>
  readonly at: number
  readonly writesAt: number
  readonly spent: boolean
}

const EMPTY: BlockState = {
  element: null,
  answers: new Map(),
  at: 0,
  writesAt: 0,
  spent: false,
}

const answersIn = (element: Element | null): BlockState['answers'] => {
  if (element === null) return new Map()
  try {
    const parsed = JSON.parse(element.textContent ?? '') as {
      readonly answers?: Readonly<Record<string, { status: number; body: unknown }>>
    }
    return new Map(Object.entries(parsed.answers ?? {}))
  } catch {
    // A block that does not parse seeds nothing: every island reads for itself.
    return new Map()
  }
}

let state: BlockState = EMPTY

/** The block of the page now shown, read again only when the page swapped it. */
const currentBlock = (): BlockState => {
  if (typeof document === 'undefined') return EMPTY
  // The data `script` itself, never another element a page's content gave the same id.
  const element = document.querySelector(`script#${BLOCK_ID}[type="application/json"]`)
  if (element !== state.element) {
    state = {
      element,
      answers: answersIn(element),
      at: Date.now(),
      writesAt: ownWriteCount(),
      spent: false,
    }
  }
  return state
}

/**
 * A block seeds nothing once this page sent a write after reading it, once a
 * write was answered at or after the moment its page was asked for (the
 * server may have drawn it before the write committed: an Undo pressed while
 * the list was on its way), or past the query client's stale time. The ask
 * time is stamped on the region a navigation swapped in
 * (`navigation/spa-nav-swap.ts`); a page the document opened on, or a refresh
 * drew, carries none, and the comparison with `NaN` is false.
 */
const isSpent = (block: BlockState): boolean =>
  block.spent ||
  block.writesAt !== ownWriteCount() ||
  (shared<number>('sovrium-answered-at') ?? 0) >=
    Number(block.element?.closest?.<HTMLElement>('[data-asked]')?.dataset.asked) ||
  Date.now() - block.at > SEED_FRESH_MS

/** Whether the page shown carries a data block: its plan ran. */
export const hasPageData = (): boolean => currentBlock().element !== null

/**
 * The block's answer to the GET of `address`, when it carries one the island
 * may start from: a success, still fresh, sent before any write of this page.
 */
export function seededAnswer(address: string): SeededAnswer | undefined {
  const block = currentBlock()
  if (block.element === null || isSpent(block)) return undefined
  const answer = block.answers.get(readKeyOfAddress(address))
  if (answer === undefined || answer.status < 200 || answer.status >= 300) return undefined
  return { ...answer, at: block.at }
}

/**
 * Whether the block of the page shown left out the read of `key` while it may
 * still seed: no block, a spent one, or any answer it carries (a refusal
 * included) leaves nothing owed.
 */
export const leftOut = (key: string): boolean => {
  const block = currentBlock()
  return block.element !== null && !isSpent(block) && !block.answers.has(key)
}

/** Keys whose carried refusal an island already started from: each answers one read. */
const takenRefusals = new WeakMap<Element, ReadonlySet<string>>()

/**
 * The block's refusal of the GET of `address` (a `4xx` other than `429`, as
 * the reader's own GET answered it), handed out once, while the block may
 * still seed: the island's first read answers from it and sends nothing. A
 * later read of the same address, an interaction or a re-read after a write,
 * goes out as usual.
 */
export function takeSeededRefusal(
  address: string
): { readonly status: number; readonly body: string } | undefined {
  const block = currentBlock()
  if (block.element === null || isSpent(block)) return undefined
  const key = readKeyOfAddress(address)
  const answer = block.answers.get(key)
  const taken = takenRefusals.get(block.element) ?? new Set<string>()
  if (answer === undefined || answer.status < 400 || answer.status >= 500 || taken.has(key))
    return undefined
  takenRefusals.set(block.element, new Set([...taken, key]))
  return { status: answer.status, body: JSON.stringify(answer.body) }
}

// A write asked the page to read again: nothing it drew may seed an island now.
subscribe('sovrium:refetch', () => {
  state = { ...currentBlock(), spent: true }
})

/**
 * The options a query starting from the page's data block adds: its answer as
 * the query's first data, dated from the block, and fresh for the query
 * client's stale time from the render, whatever the query's own stale time
 * says of an answer it read itself. Nothing when the block carries none.
 */
export function seededQueryOptions<
  T,
  Q extends { readonly state: { readonly dataUpdatedAt: number }; readonly queryHash: string },
>(address: string | undefined, read: (body: unknown) => T, own?: number | ((query: Q) => number)) {
  const seeded = address === undefined ? undefined : seededAnswer(address)
  if (seeded === undefined) return {}
  return {
    initialData: read(seeded.body),
    initialDataUpdatedAt: seeded.at,
    staleTime: (query: Q): number =>
      query.state.dataUpdatedAt === seeded.at
        ? SEED_FRESH_MS
        : typeof own === 'function'
          ? own(query)
          : (own ?? SEED_FRESH_MS), // the query client's own stale time
  }
}
