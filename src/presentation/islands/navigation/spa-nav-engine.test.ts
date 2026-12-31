/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine's rule that nothing kept is used once the browser holds another
 * session, on every way in: a page seen, a page fetched ahead, back and
 * forward, and a document the browser restores from its back-forward cache
 * (which no browser spec can reach: Playwright's Chromium runs with that cache
 * off). The engine runs here over a stand-in window and document: each test
 * imports a fresh copy of it (a distinct query), so no state crosses tests.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import type * as EngineModule from './spa-nav-engine'

const ORIGIN = 'https://desk.example.com'
const MARK = 'sovrium-session-mark'

/** A stand-in region of the page the document opened on. */
const regionStub = (stamps: Readonly<Record<string, string>>) => ({
  getAttribute: (name: string): string | null => stamps[name] ?? null,
  setAttribute: (): void => undefined,
  removeAttribute: (): void => undefined,
  contains: (): boolean => false,
  style: { setProperty: (): void => undefined, removeProperty: (): void => undefined },
})

interface Harness {
  readonly engine: typeof EngineModule
  /** The addresses a full document load was asked for. */
  readonly assigned: string[]
  /** The addresses the engine fetched. */
  readonly fetched: string[]
  readonly jar: { cookies: string }
  readonly window: EventTarget & { location: { href: string } }
}

const saved = {
  window: (globalThis as Record<string, unknown>).window,
  document: (globalThis as Record<string, unknown>).document,
  fetch: globalThis.fetch,
  BroadcastChannel: (globalThis as Record<string, unknown>).BroadcastChannel,
  PerformanceObserver: (globalThis as Record<string, unknown>).PerformanceObserver,
}

const restore = (): void => {
  const globals = globalThis as Record<string, unknown>
  globals.window = saved.window
  globals.document = saved.document
  globalThis.fetch = saved.fetch
  globals.BroadcastChannel = saved.BroadcastChannel
  globals.PerformanceObserver = saved.PerformanceObserver
}

const imports = { count: 0 }

/** A partial answer, as a Sovrium server sends one. */
const partialResponse = (mark: string): Response =>
  new Response(`<main id="main-content" data-sovrium-mark="${mark}">ahead</main>`, {
    headers: { 'X-Sovrium-Partial': 'content', 'X-Sovrium-Reader': 'reader-ada' },
  })

/**
 * The engine started on `/lobby`, opened for Ada under the session mark `m1`
 * (the browser holding it too), the lobby kept as the page the tab opened on.
 */
async function startEngine(): Promise<Harness> {
  const assigned: string[] = []
  const fetched: string[] = []
  const jar = { cookies: `${MARK}=m1` }
  const location = {
    href: `${ORIGIN}/lobby`,
    origin: ORIGIN,
    get pathname(): string {
      return new URL(location.href).pathname
    },
    assign: (url: string): void => {
      assigned.push(url)
    },
  }
  const win = Object.assign(new EventTarget(), {
    location,
    history: { pushState: (): void => undefined },
    scrollTo: (): void => undefined,
    scrollY: 0,
    scrollX: 0,
  })
  const region = regionStub({ 'data-sovrium-reader': 'reader-ada', 'data-sovrium-mark': 'm1' })
  // The cookies are read live, as `document.cookie` is (`Object.assign` would copy one reading).
  const doc = Object.defineProperty(new EventTarget(), 'cookie', { get: () => jar.cookies })
  Object.assign(doc, {
    title: 'Lobby',
    activeElement: null,
    documentElement: { dataset: {}, hasAttribute: (): boolean => false },
    getElementById: (id: string) => (id === 'main-content' ? region : null),
    querySelector: (): null => null,
    querySelectorAll: (): readonly never[] => [],
  })
  const globals = globalThis as Record<string, unknown>
  globals.window = win
  globals.document = doc
  globals.BroadcastChannel = undefined
  globals.PerformanceObserver = undefined
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetched.push(new URL(String(input), ORIGIN).pathname)
    return partialResponse('m1')
  }) as unknown as typeof fetch

  imports.count += 1
  const engine = (await import(`./spa-nav-engine.ts?case=${imports.count}`)) as typeof EngineModule
  // The region as the loader leaves it for the engine (`../client.ts`).
  ;(globalThis as Record<symbol, unknown>)[Symbol.for('sovrium-opening')] =
    '<main id="main-content" data-sovrium-reader="reader-ada" data-sovrium-mark="m1">Lobby</main>'
  engine.start(new Set())
  return { engine, assigned, fetched, jar, window: win }
}

/** Let the engine's pending promises settle. */
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('the navigation engine, once the browser holds another session', () => {
  afterEach(restore)

  test('the control: in the same session, a page seen is shown and read again behind', async () => {
    const { engine, assigned, fetched } = await startEngine()
    await engine.navigate(`${ORIGIN}/lobby`, true)
    expect(fetched).toEqual(['/lobby'])
    expect(assigned.filter((url) => url !== '/lobby')).toEqual([])
  })

  test('a page seen is not used: no partial is asked for, the address loads in full', async () => {
    const { engine, assigned, fetched, jar } = await startEngine()
    jar.cookies = `${MARK}=m2`
    await engine.navigate(`${ORIGIN}/lobby`, true)
    expect(fetched).toEqual([])
    expect(assigned).toEqual(['/lobby'])
  })

  test('no session at all (the cookies expired or were cleared) counts as another one', async () => {
    const { engine, assigned, fetched, jar } = await startEngine()
    jar.cookies = ''
    await engine.navigate(`${ORIGIN}/lobby`, true)
    expect(fetched).toEqual([])
    expect(assigned).toEqual(['/lobby'])
  })

  test('a page fetched ahead is not used, and nothing more is fetched ahead', async () => {
    const { engine, assigned, fetched, jar } = await startEngine()
    engine.prefetch(`${ORIGIN}/pipeline`)
    await settle()
    expect(fetched).toEqual(['/pipeline'])
    jar.cookies = `${MARK}=m2`
    engine.prefetch(`${ORIGIN}/accounts`)
    await engine.navigate(`${ORIGIN}/pipeline`, true)
    expect(fetched).toEqual(['/pipeline'])
    expect(assigned).toEqual(['/pipeline'])
  })

  test('back and forward do not use what was kept either', async () => {
    const { assigned, fetched, jar, window } = await startEngine()
    jar.cookies = `${MARK}=m2`
    window.location.href = `${ORIGIN}/pipeline`
    window.dispatchEvent(new Event('popstate'))
    await settle()
    expect(fetched).toEqual([])
    expect(assigned).toEqual(['/pipeline'])
  })

  test('an answer drawn under another session empties the store: the page it kept loads in full', async () => {
    const { engine, assigned, fetched } = await startEngine()
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetched.push(new URL(String(input), ORIGIN).pathname)
      return partialResponse('m2')
    }) as unknown as typeof fetch
    await engine.navigate(`${ORIGIN}/pipeline`, true)
    expect(assigned).toEqual(['/pipeline'])
    await engine.navigate(`${ORIGIN}/lobby`, true)
    expect(fetched).toEqual(['/pipeline'])
    expect(assigned).toEqual(['/pipeline', '/lobby'])
  })

  test('an in-place refresh reads nothing either: the page on screen loads in full', async () => {
    const { engine, assigned, fetched, jar } = await startEngine()
    jar.cookies = `${MARK}=m2`
    await engine.go({ quiet: true }, 0)
    expect(fetched).toEqual([])
    expect(assigned).toEqual(['/lobby'])
  })

  test('a document restored from the back-forward cache forgets everything: the next move loads in full', async () => {
    const { engine, assigned, fetched, window } = await startEngine()
    const restored = new Event('pageshow')
    Object.defineProperty(restored, 'persisted', { value: true })
    window.dispatchEvent(restored)
    await engine.navigate(`${ORIGIN}/lobby`, true)
    expect(fetched).toEqual([])
    expect(assigned).toEqual(['/lobby'])
  })
})

describe('the navigation engine, after a write', () => {
  afterEach(restore)

  for (const type of ['sovrium:wrote', 'sovrium:crud-success']) {
    test(`${type} drops the pages kept: a page seen is no longer one`, async () => {
      const { engine, fetched } = await startEngine()
      // A page seen is never fetched ahead: it is shown from memory.
      engine.prefetch(`${ORIGIN}/lobby`)
      await settle()
      expect(fetched).toEqual([])
      document.dispatchEvent(new Event(type))
      engine.prefetch(`${ORIGIN}/lobby`)
      await settle()
      expect(fetched).toEqual(['/lobby'])
    })
  }
})
