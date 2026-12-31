/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { routePath } from 'hono/route'
import { respondingRoutePath, watchRespondingRoute } from './responding-route'

/**
 * An app shaped like the server's: an outer `use('*')` reading the route after
 * `next()`, a second wildcard middleware, a specific route, a later catch-all.
 */
const buildApp = (seen: string[]) => {
  const app = new Hono()
  app.use('*', async (c, next) => {
    watchRespondingRoute(c)
    await next()
    seen.push(respondingRoutePath(c), routePath(c))
  })
  app.use('*', async (c, next) => {
    watchRespondingRoute(c)
    await next()
  })
  app.get('/posts/:id', (c) => c.text(c.req.param('id')))
  app.get('/', (c) => c.text('home'))
  app.get('/*', (c) => c.text('fallback'))
  return app
}

describe('respondingRoutePath', () => {
  test('names the specific route that answered, not the middleware nor a later catch-all', async () => {
    const seen: string[] = []
    const response = await buildApp(seen).request('/')
    expect(await response.text()).toBe('home')
    expect(seen).toEqual(['/', '/*'])
  })

  test('names the templated pattern, never the concrete path', async () => {
    const seen: string[] = []
    const response = await buildApp(seen).request('/posts/42')
    // The param still resolves for the handler: the watched index is the real one.
    expect(await response.text()).toBe('42')
    expect(seen[0]).toBe('/posts/:id')
  })

  test('names the catch-all when it is what answered', async () => {
    const seen: string[] = []
    await buildApp(seen).request('/elsewhere')
    expect(seen[0]).toBe('/*')
  })

  test('without a watch it is the current route, as routePath', async () => {
    const app = new Hono()
    const seen: string[] = []
    app.use('*', async (c, next) => {
      await next()
      seen.push(respondingRoutePath(c))
    })
    app.get('/', (c) => c.text('home'))
    await app.request('/')
    expect(seen).toEqual(['/*'])
  })
})
