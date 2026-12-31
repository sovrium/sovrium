/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The in-place refresh under the rules of the pages the tab keeps: it compares
 * the session first, passes the page it read through the reader and session
 * checks, empties what was kept before, and keeps the page read again in place
 * of the one shown, unless its answer says no cache may store it or a write
 * came while it was read. Run over a stand-in window and document whose region
 * holds unsaved input, so the page read is kept but never drawn: drawing is
 * the browser specs' to check.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { createPageStore } from './spa-nav-page-store'
import { forgetRefresh, refreshPage, type KeptPages } from './spa-nav-refresh'
import { settleMove } from './spa-nav-refresh-turn'
import { watchSession } from './spa-nav-session-mark'
import type { PartialAnswer } from './spa-nav-partial'
import type { SwapContext } from './spa-nav-swap'

const ORIGIN = 'https://desk.example.com'
const PAGE = `${ORIGIN}/accounts`

const saved = {
  window: (globalThis as Record<string, unknown>).window,
  document: (globalThis as Record<string, unknown>).document,
  DOMParser: (globalThis as Record<string, unknown>).DOMParser,
  HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
  requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
  MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
  fetch: globalThis.fetch,
}

afterEach(() => {
  const globals = globalThis as Record<string, unknown>
  globals.window = saved.window
  globals.document = saved.document
  globals.DOMParser = saved.DOMParser
  globals.HTMLElement = saved.HTMLElement
  globals.requestAnimationFrame = saved.requestAnimationFrame
  globals.MutationObserver = saved.MutationObserver
  globalThis.fetch = saved.fetch
})

/** A stand-in observer: what these tests change in a region they announce as an event. */
const quietObserver = class {
  observe(): void {}
  disconnect(): void {}
}

/** The region a whole document answers, stamped as a Sovrium server stamps it. */
const regionHtml = (reader: string, mark: string, text: string): string =>
  `<main id="main-content" data-sovrium-reader="${reader}" data-sovrium-mark="${mark}">${text}</main>`

/** A stand-in for a parsed document whose main region is `html`. */
const parsed = (html: string) => {
  const stamp = (name: string): string | null =>
    new RegExp(` ${name}="([^"]*)"`).exec(html.slice(0, html.indexOf('>') + 1))?.[1] ?? null
  const region = { outerHTML: html, getAttribute: stamp }
  return {
    title: 'Accounts',
    documentElement: { lang: 'en', dataset: {} },
    getElementById: (id: string) => (id === 'main-content' ? region : null),
    querySelector: (): null => null,
  }
}

interface Setup {
  /** The page the server answers next: its region, and its `Cache-Control`. */
  readonly answer: { html: string; cacheControl?: string }
  readonly assigned: string[]
  readonly fetched: string[]
  readonly jar: { cookies: string }
}

/**
 * The page `/accounts` on screen for Ada under the session mark `m1`, its
 * region holding unsaved input (so a refresh keeps what it read and waits to
 * draw it).
 */
function setUp(): Setup {
  const setup: Setup = {
    answer: { html: regionHtml('reader-ada', 'm1', 'fresh') },
    assigned: [],
    fetched: [],
    jar: { cookies: 'sovrium-session-mark=m1' },
  }
  const live = Object.assign(new EventTarget(), {
    isConnected: true,
    contains: (): boolean => false,
    querySelector: (selector: string): object | null =>
      selector.startsWith('[data-unsaved="true"]') ? {} : null,
    querySelectorAll: (): readonly never[] => [],
    setAttribute: (): void => undefined,
    removeAttribute: (): void => undefined,
  })
  const globals = globalThis as Record<string, unknown>
  globals.window = {
    location: {
      href: PAGE,
      origin: ORIGIN,
      assign: (url: string): void => {
        setup.assigned.push(url)
      },
    },
  }
  globals.document = Object.defineProperty(
    {
      activeElement: null,
      documentElement: { lang: 'en' },
      getElementById: (id: string) => (id === 'main-content' ? live : null),
    },
    'cookie',
    { get: () => setup.jar.cookies }
  )
  globals.MutationObserver = quietObserver
  globals.DOMParser = class {
    parseFromString(): ReturnType<typeof parsed> {
      return parsed(setup.answer.html)
    }
  }
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    setup.fetched.push(new URL(String(input), ORIGIN).pathname)
    const { html, cacheControl } = setup.answer
    return new Response(`<html><body>${html}</body></html>`, {
      headers: cacheControl === undefined ? {} : { 'Cache-Control': cacheControl },
    })
  }) as unknown as typeof fetch
  return setup
}

const CONTEXT: SwapContext = {
  islands: async () => undefined,
  ensureClient: () => undefined,
  fillSession: () => undefined,
}

/** A page kept for Ada, as the store holds one. */
const keptPage = (text: string): PartialAnswer => ({
  html: `<main id="main-content" data-sovrium-mark="m1">${text}</main>`,
  url: PAGE,
  title: 'Accounts',
  density: undefined,
  needsClient: false,
  reader: 'reader-ada',
})

/** The pages the tab keeps, as the engine hands them to a refresh, filled for Ada under `m1`. */
function keptPages(setup: Setup) {
  const store = createPageStore(async () => ({ ok: false, fallbackUrl: '' }) as never)
  store.noteReader('reader-ada')
  store.keep(PAGE, keptPage('before'))
  store.keep(`${ORIGIN}/contacts`, keptPage('contacts'))
  const session = watchSession('m1', () => setup.jar.cookies)
  const state = { forgotten: false }
  const kept: KeptPages = {
    stale: () => session.changed(),
    names: (html) => session.names(html),
    store,
    forgetEverything: () => {
      state.forgotten = true
      store.clear()
    },
  }
  return { kept, store, state }
}

describe('an in-place refresh, under the rules of the pages kept', () => {
  test('under another session mark, nothing is read: the document loads again', async () => {
    const setup = setUp()
    const { kept, store } = keptPages(setup)
    setup.jar.cookies = 'sovrium-session-mark=m2'
    await refreshPage(CONTEXT, true, kept)
    expect(setup.fetched).toEqual([])
    expect(setup.assigned).toEqual(['/accounts'])
    expect(store.seen(PAGE)?.html).toContain('before')
  })

  test('a page read again for another reader forgets everything and loads the document', async () => {
    const setup = setUp()
    setup.answer.html = regionHtml('reader-bob', 'm1', 'for bob')
    const { kept, store, state } = keptPages(setup)
    await refreshPage(CONTEXT, true, kept)
    expect(setup.fetched).toEqual(['/accounts'])
    expect(state.forgotten).toBe(true)
    expect(setup.assigned).toEqual(['/accounts'])
    expect(store.seen(PAGE)).toBeUndefined()
  })

  test('a page read again under another session mark forgets everything and loads the document', async () => {
    const setup = setUp()
    setup.answer.html = regionHtml('reader-ada', 'm2', 'other session')
    const { kept, state } = keptPages(setup)
    await refreshPage(CONTEXT, true, kept)
    expect(state.forgotten).toBe(true)
    expect(setup.assigned).toEqual(['/accounts'])
  })

  test('the page refreshed is kept as read again, never as it was before, and every other page kept is dropped', async () => {
    const setup = setUp()
    const { kept, store } = keptPages(setup)
    await refreshPage(CONTEXT, true, kept)
    expect(setup.assigned).toEqual([])
    expect(store.seen(PAGE)?.html).toContain('fresh')
    expect(store.seen(PAGE)?.html).not.toContain('data-sovrium-reader')
    expect(store.seen(`${ORIGIN}/contacts`)).toBeUndefined()
  })

  test('an answer no cache may store is drawn but never kept', async () => {
    const setup = setUp()
    setup.answer.cacheControl = 'private, no-store'
    const { kept, store } = keptPages(setup)
    await refreshPage(CONTEXT, true, kept)
    expect(setup.assigned).toEqual([])
    expect(store.seen(PAGE)).toBeUndefined()
  })

  test('a page read while a write landed is not kept: it may predate the write', async () => {
    const setup = setUp()
    const { kept, store } = keptPages(setup)
    const fetchOnce = globalThis.fetch
    // The write's own signal empties the store (`spa-nav-engine.ts`).
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      store.clear()
      return fetchOnce(input)
    }) as typeof fetch
    await refreshPage(CONTEXT, true, kept)
    expect(setup.assigned).toEqual([])
    expect(store.seen(PAGE)).toBeUndefined()
  })
})

/** A parsed region a refresh may draw: its markup, its stamps, and no script. */
const drawableRegion = (html: string) => ({
  outerHTML: html,
  getAttribute: (name: string): string | null =>
    new RegExp(` ${name}="([^"]*)"`).exec(html.slice(0, html.indexOf('>') + 1))?.[1] ?? null,
  querySelectorAll: (): readonly never[] => [],
})

/**
 * A page on screen that a refresh may draw over at once (nothing typed, no
 * focus), with each read of the page answered when the test says so; records
 * what was drawn.
 */
function setUpDrawing() {
  const drawn: string[] = []
  const answers: ((html: string) => void)[] = []
  const typed = { unsaved: false }
  const live = Object.assign(new EventTarget(), {
    isConnected: true,
    contains: (): boolean => false,
    querySelector: (selector: string): object | null =>
      typed.unsaved && selector.startsWith('[data-unsaved="true"]') ? {} : null,
    querySelectorAll: (): readonly never[] => [],
    setAttribute: (): void => undefined,
    removeAttribute: (): void => undefined,
    replaceWith: (fresh: { outerHTML: string }): void => {
      drawn.push(fresh.outerHTML)
    },
  })
  const globals = globalThis as Record<string, unknown>
  globals.window = {
    location: { href: PAGE, origin: ORIGIN, pathname: '/accounts', assign: (): void => undefined },
    scrollX: 0,
    scrollY: 0,
    scrollTo: (): void => undefined,
    sessionStorage: { removeItem: (): void => undefined },
  }
  globals.requestAnimationFrame = (run: () => void): void => run()
  globals.HTMLElement = class {}
  globals.document = Object.defineProperty(
    {
      activeElement: null,
      title: '',
      documentElement: { lang: 'en' },
      getElementById: (id: string) => (id === 'main-content' ? live : null),
      querySelectorAll: (): readonly never[] => [],
      dispatchEvent: (): boolean => true,
    },
    'cookie',
    { get: () => 'sovrium-session-mark=m1' }
  )
  globals.MutationObserver = quietObserver
  globals.DOMParser = class {
    parseFromString(text: string) {
      const html = /<main[\s\S]*<\/main>/.exec(text)?.[0] ?? ''
      return {
        title: 'Accounts',
        documentElement: { lang: 'en', dataset: {} },
        getElementById: (id: string) => (id === 'main-content' ? drawableRegion(html) : null),
        querySelector: (): null => null,
        querySelectorAll: (): readonly never[] => [],
      }
    }
  }
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      answers.push((html) => resolve(new Response(`<html><body>${html}</body></html>`)))
    })) as unknown as typeof fetch
  return { drawn, answers, typed, live }
}

/** Let every promise settled so far run its callbacks. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('refreshes asked close together', () => {
  test('those asked while one is in flight are merged into one more read, drawn last', async () => {
    const { drawn, answers } = setUpDrawing()
    const setup = { jar: { cookies: 'sovrium-session-mark=m1' } } as Setup
    const { kept } = keptPages(setup)
    const first = refreshPage(CONTEXT, true, kept)
    const second = refreshPage(CONTEXT, true, kept)
    const third = refreshPage(CONTEXT, true, kept)
    expect(second).toBe(third)
    await settle()
    // One read at a time: the writes asked during it wait for it.
    expect(answers).toHaveLength(1)
    answers[0]?.(regionHtml('reader-ada', 'm1', 'before the later writes'))
    await first
    await settle()
    expect(answers).toHaveLength(2)
    answers[1]?.(regionHtml('reader-ada', 'm1', 'after the later writes'))
    await second
    expect(answers).toHaveLength(2)
    expect(drawn).toHaveLength(2)
    expect(drawn[1]).toContain('after the later writes')
  })

  test('a read naming another reader forgets every page kept, and nothing is drawn of it', async () => {
    const { drawn, answers } = setUpDrawing()
    const setup = { jar: { cookies: 'sovrium-session-mark=m1' } } as Setup
    const { kept, state } = keptPages(setup)
    const first = refreshPage(CONTEXT, true, kept)
    await settle()
    answers[0]?.(regionHtml('reader-bob', 'm1', 'for bob'))
    await first
    expect(state.forgotten).toBe(true)
    expect(drawn).toEqual([])
  })

  test('a navigation drops the read in flight and the refresh waiting behind it', async () => {
    const { drawn, answers } = setUpDrawing()
    const setup = { jar: { cookies: 'sovrium-session-mark=m1' } } as Setup
    const { kept } = keptPages(setup)
    const first = refreshPage(CONTEXT, true, kept)
    const merged = refreshPage(CONTEXT, true, kept)
    await settle()
    forgetRefresh()
    // Asked while the reader is moving: the page moved to is read by the move.
    await refreshPage(CONTEXT, true, kept)
    answers[0]?.(regionHtml('reader-ada', 'm1', 'the page left'))
    await first
    await merged
    settleMove()
    expect(answers).toHaveLength(1)
    expect(drawn).toEqual([])
  })

  test('a page read for an address the reader has since left is never drawn', async () => {
    const { drawn, answers } = setUpDrawing()
    const setup = { jar: { cookies: 'sovrium-session-mark=m1' } } as Setup
    const { kept } = keptPages(setup)
    const first = refreshPage(CONTEXT, true, kept)
    await settle()
    const { location } = (globalThis as unknown as { window: { location: { href: string } } })
      .window
    location.href = `${PAGE}?saved=1`
    answers[0]?.(regionHtml('reader-ada', 'm1', 'the page left'))
    await first
    expect(drawn).toEqual([])
  })
})

/** A region that waits, the page read for it answered once. */
const waitingPage = async () => {
  const page = setUpDrawing()
  const { kept, store } = keptPages({ jar: { cookies: 'sovrium-session-mark=m1' } } as Setup)
  page.typed.unsaved = true
  const refresh = refreshPage(CONTEXT, true, kept)
  await settle()
  page.answers[0]?.(regionHtml('reader-ada', 'm1', 'read while waiting'))
  await refresh
  expect(page.drawn).toEqual([])
  return { ...page, store }
}

describe('a page read while its region waits', () => {
  test('is drawn once the region is free, without another read', async () => {
    const { drawn, answers, typed, live } = await waitingPage()
    typed.unsaved = false
    live.dispatchEvent(new Event('input'))
    await settle()
    expect(answers).toHaveLength(1)
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toContain('read while waiting')
  })

  test('is read again instead when a write came since: it would hide that write', async () => {
    const { drawn, answers, typed, live, store } = await waitingPage()
    store.clear()
    typed.unsaved = false
    live.dispatchEvent(new Event('input'))
    await settle()
    expect(answers).toHaveLength(2)
    answers[1]?.(regionHtml('reader-ada', 'm1', 'read after the write'))
    await settle()
    await settle()
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toContain('read after the write')
  })
})
