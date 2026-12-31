/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AHEAD_KEPT,
  AHEAD_TTL_MS,
  createPageStore,
  PAGE_SIZE_MAX,
  PAGES_KEPT,
} from './spa-nav-page-store'
import type { FetchedPartial, PartialAnswer } from './spa-nav-partial'

const pageAt = (url: string, reader = 'ada', html = '<main></main>'): PartialAnswer => ({
  html,
  url,
  title: undefined,
  density: undefined,
  needsClient: false,
  reader,
})

const answerFor = (url: string): FetchedPartial => ({ ok: true, answer: pageAt(url) })

/** A fetcher recording each request and the signal it was given, answering at once. */
const recordingFetcher = () => {
  const calls: { readonly url: string; readonly signal: AbortSignal }[] = []
  const fetcher = (url: string, signal: AbortSignal): Promise<FetchedPartial> => {
    calls.push({ url, signal })
    return Promise.resolve(answerFor(url))
  }
  return { calls, fetcher }
}

const never = (): Promise<FetchedPartial> => new Promise<FetchedPartial>(() => undefined)

describe('pages fetched ahead', () => {
  test('fetches a page once, and hands the answer to the click once', async () => {
    const { calls, fetcher } = recordingFetcher()
    const store = createPageStore(fetcher, () => 0)
    store.prefetch('/hours')
    store.prefetch('/hours')
    expect(calls.map((call) => call.url)).toEqual(['/hours'])
    await Promise.resolve()
    expect(store.hasArrived('/hours')).toBe(true)
    expect(await store.take('/hours')).toEqual(answerFor('/hours'))
    expect(store.take('/hours')).toBeUndefined()
  })

  test('keeps a page 30 seconds', () => {
    let now = 0
    const store = createPageStore(recordingFetcher().fetcher, () => now)
    store.prefetch('/team')
    now = AHEAD_TTL_MS
    expect(store.take('/team')).toBeDefined()
    store.prefetch('/team')
    now += AHEAD_TTL_MS + 1
    expect(store.take('/team')).toBeUndefined()
  })

  test('a new prefetch aborts the one still in flight', () => {
    const signals: AbortSignal[] = []
    const store = createPageStore((_url, signal) => {
      signals.push(signal)
      return never()
    })
    store.prefetch('/a')
    store.prefetch('/b')
    expect(signals[0]?.aborted).toBe(true)
    expect(signals[1]?.aborted).toBe(false)
    expect(store.take('/a')).toBeUndefined()
    expect(store.take('/b')).toBeDefined()
  })

  test('keeps at most five pages, dropping the oldest', async () => {
    const store = createPageStore(recordingFetcher().fetcher, () => 0)
    const urls = Array.from({ length: AHEAD_KEPT + 1 }, (_, index) => `/page-${index}`)
    // Each prefetch settles before the next one would abort it.
    for (const url of urls) {
      store.prefetch(url)
      await Promise.resolve()
    }
    expect(store.take('/page-0')).toBeUndefined()
    expect(store.take(`/page-${AHEAD_KEPT}`)).toBeDefined()
  })

  test('a failed prefetch is not kept', async () => {
    const store = createPageStore(() => Promise.resolve({ ok: false, fallbackUrl: '/x' }))
    store.prefetch('/x')
    await Promise.resolve()
    await Promise.resolve()
    expect(store.take('/x')).toBeUndefined()
  })

  test('a page already seen is not fetched ahead: its revisit reads it again anyway', () => {
    const { calls, fetcher } = recordingFetcher()
    const store = createPageStore(fetcher, () => 0)
    store.noteReader('ada')
    store.keep('/pipeline', pageAt('/pipeline'))
    store.prefetch('/pipeline')
    expect(calls).toEqual([])
  })
})

describe('pages seen', () => {
  test('counts how often it was emptied, so a page read across an emptying is told apart', () => {
    const store = createPageStore(never)
    expect(store.clears()).toBe(0)
    store.clear()
    store.clear()
    expect(store.clears()).toBe(2)
  })

  test('a page seen is handed back for its reader, as often as it is asked', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/pipeline', pageAt('/pipeline'))
    expect(store.seen('/pipeline')?.url).toBe('/pipeline')
    expect(store.seen('/pipeline')?.url).toBe('/pipeline')
    expect(store.seen('/accounts')).toBeUndefined()
  })

  test(`keeps the ${PAGES_KEPT} most recently shown, the least recently shown going first`, () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    const urls = Array.from({ length: PAGES_KEPT }, (_, index) => `/page-${index}`)
    urls.forEach((url) => store.keep(url, pageAt(url)))
    // Showing the oldest again makes /page-1 the least recently shown.
    expect(store.seen('/page-0')).toBeDefined()
    store.keep('/page-new', pageAt('/page-new'))
    expect(store.seen('/page-0')).toBeDefined()
    expect(store.seen('/page-1')).toBeUndefined()
    expect(store.seen('/page-new')).toBeDefined()
  })

  test('a partial over the size limit is not kept, and drops the copy kept before', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/big', pageAt('/big'))
    store.keep('/big', pageAt('/big', 'ada', 'x'.repeat(PAGE_SIZE_MAX + 1)))
    expect(store.seen('/big')).toBeUndefined()
  })

  test('an answer no cache may store is not kept, and drops the copy kept before', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/invite', pageAt('/invite'))
    store.keep('/invite', { ...pageAt('/invite'), noStore: true })
    expect(store.seen('/invite')).toBeUndefined()
  })

  test('forgetting one page leaves the others', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/a', pageAt('/a'))
    store.keep('/b', pageAt('/b'))
    store.forget('/a')
    expect(store.seen('/a')).toBeUndefined()
    expect(store.seen('/b')).toBeDefined()
  })

  test('a page prefetched and then kept is a page seen', async () => {
    const store = createPageStore(recordingFetcher().fetcher)
    store.noteReader('ada')
    store.prefetch('/hours')
    const fetched = await store.take('/hours')
    if (fetched?.ok !== true) throw new Error('expected an answer')
    store.keep('/hours', fetched.answer)
    expect(store.seen('/hours')).toBeDefined()
    expect(store.take('/hours')).toBeUndefined()
  })
})

describe('the reader', () => {
  test('a page is never handed back to another reader', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/private', pageAt('/private', 'ada'))
    expect(store.noteReader('bob')).toBe(false)
    expect(store.seen('/private')).toBeUndefined()
    // Not even once the first reader is named again: the store was emptied.
    store.noteReader('ada')
    expect(store.seen('/private')).toBeUndefined()
  })

  test('the same reader named again keeps every page', () => {
    const store = createPageStore(never)
    store.noteReader('ada')
    store.keep('/a', pageAt('/a'))
    expect(store.noteReader('ada')).toBe(true)
    expect(store.seen('/a')).toBeDefined()
  })

  test('nothing is handed back before any answer has named a reader', () => {
    const store = createPageStore(never)
    store.keepOpening('/', pageAt('/', ''))
    expect(store.seen('/')).toBeUndefined()
  })

  test('the page the document opened on is taken as the first reader named', () => {
    const store = createPageStore(never)
    store.keepOpening('/', { ...pageAt('/'), reader: undefined })
    store.noteReader('ada')
    expect(store.seen('/')).toBeDefined()
    store.noteReader('bob')
    expect(store.seen('/')).toBeUndefined()
  })

  test('a page the document opened on, stamped for one reader, is never handed to the next', () => {
    // The engine notes the stamp, then keeps the page for it; the first
    // answer naming someone else (a change in another tab, missed) empties it.
    const store = createPageStore(never)
    expect(store.noteReader('ada')).toBe(true)
    store.keep('/', pageAt('/', 'ada'))
    expect(store.noteReader('bob')).toBe(false)
    expect(store.seen('/')).toBeUndefined()
  })

  test('a static host names no reader, and its pages are kept all the same', () => {
    const store = createPageStore(never)
    store.noteReader(undefined)
    store.keep('/about', { ...pageAt('/about'), reader: undefined })
    expect(store.seen('/about')).toBeDefined()
  })
})

describe('clearing', () => {
  test('drops every page, of both kinds, and aborts the one in flight, so none reaches a later reader', async () => {
    const signals: AbortSignal[] = []
    let settle: (() => void) | undefined
    const store = createPageStore(
      (url, signal) => {
        signals.push(signal)
        return url === '/payroll'
          ? Promise.resolve(answerFor(url))
          : new Promise<FetchedPartial>((resolve) => {
              settle = () => resolve(answerFor(url))
            })
      },
      () => 0
    )
    store.noteReader('ada')
    store.keep('/private', pageAt('/private'))
    store.prefetch('/payroll')
    await Promise.resolve()
    store.prefetch('/salaries')
    store.clear()
    expect(signals[1]?.aborted).toBe(true)
    expect(store.hasArrived('/payroll')).toBe(false)
    expect(store.take('/payroll')).toBeUndefined()
    expect(store.take('/salaries')).toBeUndefined()
    expect(store.seen('/private')).toBeUndefined()
    // An answer that lands after the clear is not kept either.
    settle?.()
    await Promise.resolve()
    expect(store.take('/salaries')).toBeUndefined()
  })
})
