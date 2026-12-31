/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeEach, describe, expect, mock, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { PageCache } from '@/application/ports/services/page-cache'
import {
  clearPageCache,
  getCachedPage,
  setCachedPage,
} from '@/infrastructure/server/cache/page-cache-service'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { renderWithCache } from './page-render-pipeline'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

beforeEach(async () => {
  await Effect.runPromise(clearPageCache)
})

/** The real page store, published as the one domain service the pipeline reaches for. */
const domainContext = Context.make(PageCache, {
  get: getCachedPage,
  set: setCachedPage,
}) as unknown as DomainContext

/**
 * A static page, rendered for whoever asks. On a server reading sessions (`readsSessions`)
 * every request resolves to none — as a session read that failed does.
 */
const serverFor = (readsSessions = true) => {
  const renderPage = mock(() => '<html><body>Home</body></html>')
  const config = {
    app: { name: 'test-app' } as App,
    ...(readsSessions ? { getSession: async () => undefined } : {}),
    renderPage,
    renderNotFoundPage: () => '<html>404</html>',
    renderErrorPage: () => '<html>500</html>',
  } as unknown as HonoAppConfig
  const app = new Hono()
  app.use('*', domainContextMiddleware(domainContext))
  app.get('*', async (c) => (await renderWithCache(config, '/', {}, c)) ?? c.notFound())
  return { app, renderPage }
}

describe('renderWithCache — a request carrying a credential', () => {
  test.each([
    ['a session cookie', { cookie: 'better-auth.session_token=abc.def' }],
    ['an API key', { 'x-api-key': 'key-123' }],
    ['an Authorization header', { authorization: 'Bearer token' }],
  ])(
    'is answered for its sender alone and stores nothing when it carries %s and no session resolved',
    async (_label, headers) => {
      const { app } = serverFor()

      const sent = await app.request('/', { headers })
      expect(sent.headers.get('cache-control')).toBe('private, no-cache')
      expect(sent.headers.get('x-render-cache')).toBe('bypass')

      // The next visitor renders afresh: nothing was kept from the request above.
      const next = await app.request('/')
      expect(next.headers.get('x-render-cache')).toBe('miss')
    }
  )
})

describe('renderWithCache — a server reading no session', () => {
  test('caches a page whatever cookie the request carries, since it resolves nobody', async () => {
    const { app } = serverFor(false)

    const first = await app.request('/', { headers: { cookie: 'better-auth.session_token=a.b' } })
    expect(first.headers.get('x-render-cache')).toBe('miss')
    expect(first.headers.get('cache-control')).toBe('public, max-age=300')
  })
})

describe('renderWithCache — a visitor carrying no credential', () => {
  test('is cached and shared exactly as before', async () => {
    const { app, renderPage } = serverFor()

    const first = await app.request('/', { headers: { cookie: 'lang=fr' } })
    expect(first.headers.get('x-render-cache')).toBe('miss')
    expect(first.headers.get('cache-control')).toBe('public, max-age=300')

    const second = await app.request('/')
    expect(second.headers.get('x-render-cache')).toBe('hit')
    expect(renderPage).toHaveBeenCalledTimes(1)
  })
})

describe('renderWithCache — a request asking for some of the page’s regions', () => {
  const ASK = { 'X-Sovrium-Partial': 'regions' }

  test('is never answered from the page store, nor kept in it', async () => {
    const { app, renderPage } = serverFor()
    const first = await app.request('/', { headers: { ...ASK, 'X-Sovrium-Tables': 'projects' } })
    expect(first.status).toBe(204)
    expect(first.headers.get('cache-control')).toBe('private, no-store')
    expect(first.headers.get('x-sovrium-partial')).toBe('regions')
    // The next visitor's page is drawn afresh: nothing was kept from the request above.
    expect((await app.request('/')).headers.get('x-render-cache')).toBe('miss')
    expect(renderPage).toHaveBeenCalledTimes(2)
  })

  test('one naming more than a request may is refused, for its sender alone, before anything is drawn', async () => {
    const { app, renderPage } = serverFor()
    const many = Array.from({ length: 21 }, (_, index) => `t${String(index)}`).join(',')
    const refused = await app.request('/', { headers: { ...ASK, 'X-Sovrium-Tables': many } })
    expect(refused.status).toBe(400)
    expect(refused.headers.get('cache-control')).toBe('private, no-store')
    expect(renderPage).not.toHaveBeenCalled()
  })

  test('an address naming the ask is answered the page, exactly as without it', async () => {
    const { app } = serverFor()
    const asked = await app.request('/?_partial=regions&_tables=projects&_regions=aaaaaaaaaaaaaaaa')
    expect(asked.status).toBe(200)
    expect(asked.headers.get('x-sovrium-partial')).toBeNull()
    expect(asked.headers.get('cache-control')).toBe('public, max-age=300')
    expect(await asked.text()).toBe('<html><body>Home</body></html>')
  })
})
