/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pages in-page navigation keeps, in the memory of the tab and nowhere
 * else: never `localStorage`, `sessionStorage`, IndexedDB or the Cache
 * Storage, so closing the tab forgets them all and nothing outlives it on a
 * shared device.
 *
 * Two kinds of entry share ONE store, so there is one place to forget:
 *
 *  - a page **fetched ahead** of a click, asked for once the pointer or the
 *    focus rested on its link: at most {@link AHEAD_KEPT}, each for
 *    {@link AHEAD_TTL_MS}, never shown before its click, and swapped in by that
 *    click without being read again;
 *  - a page **seen** in the tab: the partial the server answered for it (never
 *    a copy of the page as it stood on screen), up to {@link PAGES_KEPT}, the
 *    least recently shown going first, none over {@link PAGE_SIZE_MAX}, and
 *    none its answer said no cache may store (`no-store`).
 *    Back, forward and a link to it show it at once, then read it again.
 *
 * Every page seen names the reader it was drawn for. The store knows the
 * reader the latest answer named ({@link PageStore.noteReader}): an answer for
 * someone else empties it, and a page is only ever handed back for the reader
 * it was drawn for. The page a document opened on names its reader in the
 * stamp the server put on its region; a page with no stamp (a static host's)
 * names none until the first answer does, and is then taken as theirs.
 */

import type { FetchedPartial, PartialAnswer } from './spa-nav-partial'

/** How many pages seen are kept. */
export const PAGES_KEPT = 20

/** The largest partial kept, in characters of its markup (about 1 MB). */
export const PAGE_SIZE_MAX = 1_000_000

/** How long a page fetched ahead is kept for its click. */
export const AHEAD_TTL_MS = 30_000

/** How many pages fetched ahead are kept at once. */
export const AHEAD_KEPT = 5

/** A page fetched ahead: its answer (possibly still on its way) and when it was asked. */
interface Ahead {
  readonly url: string
  readonly at: number
  readonly answer: Promise<FetchedPartial>
  readonly controller: AbortController
}

/** A page seen: the partial answered for it, and the reader it was drawn for. */
interface Seen {
  readonly url: string
  readonly answer: PartialAnswer
  /** `undefined` for the page the document opened on, until an answer names its reader. */
  readonly reader: string | undefined
}

/** Fetches a partial ahead of the click, cancellable by its signal. */
export type AheadFetcher = (url: string, signal: AbortSignal) => Promise<FetchedPartial>

export interface PageStore {
  /** Fetch `url` ahead of a click, unless it is kept already, seen or on its way. */
  readonly prefetch: (url: string) => void
  /** The answer fetched ahead for `url`, removed from the store, or `undefined` when none is fresh. */
  readonly take: (url: string) => Promise<FetchedPartial> | undefined
  /** Whether a fresh answer fetched ahead for `url` has already arrived. */
  readonly hasArrived: (url: string) => boolean
  /** Keep `answer` as the page seen at `url`, the most recently shown; a page too large is dropped. */
  readonly keep: (url: string, answer: PartialAnswer) => void
  /** Keep the page a document opened on, whose reader the next answer names. */
  readonly keepOpening: (url: string, answer: PartialAnswer) => void
  /** The page seen at `url`, for the reader the latest answer named, or `undefined`. */
  readonly seen: (url: string) => PartialAnswer | undefined
  /** Forget the page seen at `url`. */
  readonly forget: (url: string) => void
  /**
   * Note the reader an answer named. Returns `false`, having emptied the
   * store, when it is someone other than the reader named before.
   */
  readonly noteReader: (reader: string | undefined) => boolean
  /** Forget every page, and abort the one on its way: the one way to empty the store. */
  readonly clear: () => void
  /** How many times the store was emptied: a page read before one of them predates it. */
  readonly clears: () => number
}

/** The pages fetched ahead: at most {@link AHEAD_KEPT}, each for {@link AHEAD_TTL_MS}, one in flight. */
function aheadPages(fetcher: AheadFetcher, now: () => number) {
  let kept: readonly Ahead[] = []
  const arrived = new WeakSet<Promise<FetchedPartial>>()
  let inFlight: Ahead | undefined

  const fresh = (): readonly Ahead[] => {
    const cutoff = now() - AHEAD_TTL_MS
    kept = kept.filter((entry) => entry.at >= cutoff)
    return kept
  }
  const find = (url: string): Ahead | undefined => fresh().find((entry) => entry.url === url)

  return {
    has: (url: string): boolean => find(url) !== undefined,
    prefetch: (url: string): void => {
      const previous = inFlight
      previous?.controller.abort()
      const controller = new AbortController()
      const answer = fetcher(url, controller.signal)
      const entry: Ahead = { url, at: now(), answer, controller }
      inFlight = entry
      kept = [...fresh().filter((other) => other !== previous), entry].slice(-AHEAD_KEPT)
      void answer.then((fetched) => {
        if (inFlight === entry) inFlight = undefined
        // An aborted or failed prefetch is not worth keeping: the click asks again.
        if (fetched.ok) arrived.add(answer)
        else kept = kept.filter((other) => other !== entry)
      })
    },
    take: (url: string): Promise<FetchedPartial> | undefined => {
      const entry = find(url)
      if (entry === undefined) return undefined
      kept = kept.filter((other) => other !== entry)
      if (inFlight === entry) inFlight = undefined
      return entry.answer
    },
    hasArrived: (url: string): boolean => {
      const entry = find(url)
      return entry !== undefined && arrived.has(entry.answer)
    },
    clear: (): void => {
      inFlight?.controller.abort()
      inFlight = undefined
      kept = []
    },
  }
}

/** The pages seen, least recently shown first, and the reader the latest answer named. */
function seenPages() {
  let kept: readonly Seen[] = []
  let reader: string | undefined

  const find = (url: string): Seen | undefined =>
    kept.find((entry) => entry.url === url && reader !== undefined && entry.reader === reader)
  const without = (url: string): readonly Seen[] => kept.filter((entry) => entry.url !== url)
  const store = (entry: Seen): void => {
    kept =
      entry.answer.html.length > PAGE_SIZE_MAX || entry.answer.noStore === true
        ? without(entry.url)
        : [...without(entry.url), entry].slice(-PAGES_KEPT)
  }

  return {
    has: (url: string): boolean => find(url) !== undefined,
    keep: (url: string, answer: PartialAnswer): void =>
      store({ url, answer, reader: answer.reader ?? '' }),
    keepOpening: (url: string, answer: PartialAnswer): void =>
      store({ url, answer, reader: undefined }),
    seen: (url: string): PartialAnswer | undefined => {
      const entry = find(url)
      if (entry === undefined) return undefined
      kept = [...without(url), entry]
      return entry.answer
    },
    forget: (url: string): void => {
      kept = without(url)
    },
    noteReader: (named: string | undefined): boolean => {
      const next = named ?? ''
      const same = reader === undefined || reader === next
      reader = next
      // The page the document opened on was drawn for whoever was reading then:
      // with no sign of a change since, that is the reader now named.
      kept = same
        ? kept.map((entry) => (entry.reader === undefined ? { ...entry, reader: next } : entry))
        : []
      return same
    },
    clear: (): void => {
      kept = []
    },
  }
}

/** A store over `fetcher`, reading the time from `now`. */
export function createPageStore(fetcher: AheadFetcher, now: () => number = Date.now): PageStore {
  const ahead = aheadPages(fetcher, now)
  const seen = seenPages()
  let clears = 0
  const clear = (): void => {
    clears += 1
    ahead.clear()
    seen.clear()
  }
  return {
    prefetch: (url) => {
      if (!ahead.has(url) && !seen.has(url)) ahead.prefetch(url)
    },
    take: ahead.take,
    hasArrived: ahead.hasArrived,
    keep: seen.keep,
    keepOpening: seen.keepOpening,
    seen: seen.seen,
    forget: seen.forget,
    noteReader: (reader) => {
      if (seen.noteReader(reader)) return true
      ahead.clear()
      return false
    },
    clear,
    clears: () => clears,
  }
}
