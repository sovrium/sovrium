/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drainAccountRequests, SENT_CAP } from './spa-nav-account'

const ORIGIN = 'https://app.example.com'

/** What the stand-in browser `fetch` was called with, and the answer it gave. */
const calls: { readonly self: unknown; readonly args: readonly unknown[] }[] = []
const ANSWER = Promise.resolve(new Response('ok'))

type Globals = { window?: unknown; document?: unknown }
const globals = globalThis as Globals

let wrapped: typeof fetch
let recorded: Set<string>

const listen = (): void => undefined

/** The listeners the interceptor installed on `window`, by event type: each takes the engine's source last. */
const windowListeners = new Map<string, (event: unknown, source?: () => Promise<unknown>) => void>()

/** What the page on screen holds that the server drew from a read: asked by selector. */
const drawn = { held: false, asked: [] as string[] }

/**
 * When the opening region's markup was read, relative to the interceptor's
 * arrival: each read notes whether the interceptor had already replaced
 * `window.fetch`, which it does as it evaluates.
 */
const reads: string[] = []
const browserFetch = function (this: unknown, ...args: unknown[]) {
  calls.push({ self: this, args })
  return ANSWER
}
const OPENING = Symbol.for('sovrium-opening')
const holder = globalThis as Record<symbol, unknown>
const openingRegion = {
  setAttribute: (): void => undefined,
  get outerHTML(): string {
    const arrived = (globals.window as { fetch: unknown }).fetch !== browserFetch
    reads.push(arrived ? 'read after the interceptor' : 'read before the interceptor')
    return '<main id="main-content">as the server sent it</main>'
  },
}

beforeAll(async () => {
  globals.document = {
    addEventListener: listen,
    getElementById: (id: string) => (id === 'main-content' ? openingRegion : null),
    querySelector: (selector: string) => {
      drawn.asked.push(selector)
      return drawn.held ? {} : null
    },
    // The page's runtime tag, naming the one feature this file is about.
    querySelectorAll: () => [{ dataset: { sovriumRuntime: 'navigation' } }],
  }
  globals.window = {
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      windowListeners.set(type, listener)
    },
    fetch: browserFetch,
  }
  // The loader first, as a page runs it: it reads the region, then asks for
  // the interceptor, which is the module imported below.
  await import('../client')
  reads.push('loader ran')
  const module = await import('./spa-nav-interceptor')
  reads.push('interceptor imported')
  recorded = module.authRequests
  wrapped = (globals.window as { fetch: typeof fetch }).fetch
})

afterAll(() => {
  delete holder[OPENING]
  delete globals.window
  delete globals.document
})

beforeEach(() => {
  calls.length = 0
  recorded.clear()
})

describe('the fetch wrapper of the click interceptor', () => {
  test('calls the browser fetch with the same this and arguments, and returns its answer', () => {
    const self = { marker: true }
    const init = { method: 'POST' }
    expect(wrapped.call(self, '/api/auth/sign-out', init)).toBe(ANSWER)
    expect(calls).toEqual([{ self, args: ['/api/auth/sign-out', init] }])
  })

  test('records a string, a URL and a Request alike, by their address', () => {
    void wrapped('/api/auth/sign-out')
    void wrapped(new URL(`${ORIGIN}/api/auth/organization/set-active`))
    void wrapped(new Request(`${ORIGIN}/api/auth/admin/impersonate-user`, { method: 'POST' }))
    expect([...recorded]).toEqual([
      '/api/auth/sign-out',
      `${ORIGIN}/api/auth/organization/set-active`,
      `${ORIGIN}/api/auth/admin/impersonate-user`,
    ])
  })

  test('records nothing outside the auth API', () => {
    void wrapped('/api/tables/1/records')
    void wrapped(new URL(`${ORIGIN}/pages/about`))
    expect(recorded.size).toBe(0)
  })

  test('never throws for an input it cannot read: the browser fetch answers it', () => {
    const unreadable = {
      toString: () => {
        throw new Error('unreadable')
      },
    }
    expect(() => wrapped(unreadable as unknown as string)).not.toThrow()
    expect(() => wrapped(undefined as unknown as string)).not.toThrow()
    expect(calls).toHaveLength(2)
  })

  test('stops recording at the account reader cap, which then reads as a change', () => {
    // Recorded by path, so only distinct paths fill it.
    for (let i = 0; i < SENT_CAP + 10; i += 1) void wrapped(`/api/auth/step-${i}`)
    expect(recorded.size).toBe(SENT_CAP)
    expect(drainAccountRequests(recorded, ORIGIN)).toBe(true)
  })

  test('a sign-out among many unrelated requests is still found once read', () => {
    for (let i = 0; i < 300; i += 1) void wrapped(`/api/tables/1/records?page=${i}`)
    void wrapped('/api/auth/sign-out')
    expect(drainAccountRequests(recorded, `http://localhost`)).toBe(true)
    expect(recorded.size).toBe(0)
  })
})

describe('a navigation another island asks for', () => {
  test.each(['/_admin/tables', '/api/tables/1/records', 'https://elsewhere.example/page'])(
    'leaves %p unclaimed, for the asker to load itself',
    (url) => {
      const saved = (globalThis as { location?: unknown }).location
      ;(globalThis as { location?: unknown }).location = {
        href: `${ORIGIN}/projects`,
        origin: ORIGIN,
        pathname: '/projects',
        search: '',
      }
      const claimed: string[] = []
      try {
        windowListeners.get('sovrium:admin-navigate')?.({
          detail: { url },
          preventDefault: () => claimed.push(url),
        })
      } finally {
        ;(globalThis as { location?: unknown }).location = saved
      }
      expect(claimed).toEqual([])
    }
  )
})

/** Once every promise a listener started has settled. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const write = (source: () => Promise<unknown>, detail: unknown = { table: 'projects' }): void =>
  windowListeners.get('sovrium:crud-success')?.({ detail }, source)
const navigation = (source: () => Promise<unknown>, detail: unknown): string[] => {
  const claimed: string[] = []
  windowListeners.get('sovrium:admin-navigate')?.(
    { detail, preventDefault: () => claimed.push('claimed') },
    source
  )
  return claimed
}

describe('a write, heard before the engine has loaded', () => {
  /** The storage and the location the one reload per tab goes through. */
  const reloads: string[] = []
  const stored = new Map<string, string>()
  const PAGE = {
    href: `${ORIGIN}/projects`,
    origin: ORIGIN,
    pathname: '/projects',
    search: '',
    reload: () => void reloads.push('reload'),
  }
  const savedLocation = (globalThis as { location?: unknown }).location

  /** A source that cannot be fetched, as a browser says so; and the engine one that can hands over. */
  const sourced = { asked: 0 }
  const unfetched = (): Promise<never> => {
    sourced.asked += 1
    return Promise.reject(new TypeError('Failed to fetch dynamically imported module: /x.js'))
  }
  const engine = { started: [] as unknown[], asked: [] as unknown[] }
  const fetched = (): Promise<unknown> => {
    sourced.asked += 1
    return Promise.resolve({
      start: (sent: unknown) => void engine.started.push(sent),
      go: (request: unknown) => void engine.asked.push(request),
    })
  }
  beforeAll(() => {
    const window = globals.window as unknown as Record<string, unknown>
    window['sessionStorage'] = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    }
    window['location'] = PAGE
    ;(globalThis as { location?: unknown }).location = PAGE
  })

  afterAll(() => {
    ;(globalThis as { location?: unknown }).location = savedLocation
  })

  beforeEach(() => {
    drawn.held = false
    drawn.asked.length = 0
    sourced.asked = 0
    reloads.length = 0
  })

  test('a page holding nothing the server drew from a read asks for no engine', async () => {
    write(fetched)
    await settled()
    expect(drawn.asked).toEqual(['[data-reads],[data-sovrium-region]'])
    expect(sourced.asked).toBe(0)
    expect(engine.started).toEqual([])
  })

  test('an engine that cannot be fetched leaves the page as it is: a write never reloads it', async () => {
    drawn.held = true
    write(unfetched)
    write(unfetched)
    await settled()
    // Asked for at each write, and neither reloads the document nor spends the tab's one reload.
    expect(sourced.asked).toBe(2)
    expect(reloads).toEqual([])
    expect(stored.size).toBe(0)
  })

  test('a navigation asked for without the engine loads the document again, once per tab', async () => {
    expect(navigation(unfetched, { url: '/clients' })).toEqual(['claimed'])
    await settled()
    expect(reloads).toEqual(['reload'])
    expect(navigation(unfetched, { quiet: false })).toEqual(['claimed'])
    await settled()
    expect(reloads).toEqual(['reload'])
  })

  test('a failed fetch is not kept: the next write asks again and reaches the engine', async () => {
    drawn.held = true
    const detail = { table: 'projects', operation: 'update' }
    write(fetched, detail)
    await settled()
    expect(sourced.asked).toBe(1)
    expect(engine.started).toEqual([recorded])
    expect(engine.asked).toEqual([detail])
    // The engine is started once, however often it is asked for.
    write(fetched, detail)
    await settled()
    expect(engine.started).toHaveLength(1)
    expect(engine.asked).toHaveLength(2)
    expect(reloads).toEqual([])
  })
})

describe('the opening page', () => {
  test('its region is read once, by the loader as it starts, before the interceptor arrives', () => {
    // The loader is a deferred module ahead of the island entry, so its read
    // comes before any island draws; the interceptor, behind an `import()`,
    // arrives before or after the islands and reads no markup at all.
    expect(reads).toEqual(['read before the interceptor', 'loader ran', 'interceptor imported'])
  })

  test('the loader leaves the markup where the engine takes it', () => {
    expect(holder[OPENING]).toBe('<main id="main-content">as the server sent it</main>')
  })
})

describe('other tabs', () => {
  test('every auth request is announced on the account channel as it leaves', async () => {
    const channel = new BroadcastChannel('sovrium-auth')
    const heard = new Promise<unknown>((resolve) => {
      channel.onmessage = (event) => resolve(event.data)
    })
    void wrapped('/api/auth/sign-out')
    expect(await heard).toBe('/api/auth/sign-out')
    channel.close()
  })

  test('an auth request is announced by its path alone, never its query', async () => {
    const channel = new BroadcastChannel('sovrium-auth')
    const heard = new Promise<unknown>((resolve) => {
      channel.onmessage = (event) => resolve(event.data)
    })
    void wrapped('/api/auth/verify-email?token=one-time-secret')
    expect(await heard).toBe('/api/auth/verify-email')
    expect([...recorded].some((url) => url.includes('one-time-secret'))).toBe(false)
    channel.close()
  })

  test('nothing outside the auth API is announced', async () => {
    const channel = new BroadcastChannel('sovrium-auth')
    const heard: unknown[] = []
    channel.onmessage = (event) => heard.push(event.data)
    void wrapped('/api/tables/1/records')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(heard).toEqual([])
    channel.close()
  })
})
