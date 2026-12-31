/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { noteWrite } from '@/infrastructure/database/drizzle/read-routing'
import { mayReadReplica, replicaReadRoutingMiddleware } from './replica-read-routing'

describe('mayReadReplica', () => {
  test('a GET or HEAD of the app reads may use a replica', () => {
    expect(mayReadReplica('GET', '/api/tables/products/records')).toBe(true)
    expect(mayReadReplica('HEAD', '/')).toBe(true)
    expect(mayReadReplica('GET', '/api/authors')).toBe(true)
  })

  test('a write never does', () => {
    ;['POST', 'PUT', 'PATCH', 'DELETE'].forEach((method) =>
      expect(mayReadReplica(method, '/api/tables/products/records')).toBe(false)
    )
  })

  test('sign-in, the console, and anything that starts a run stay on the primary', () => {
    ;[
      '/api/auth/get-session',
      '/api/admin/tables',
      '/api/admin',
      '/api/automations/sync/webhook',
      '/fn/quotes/price',
    ].forEach((path) => expect(mayReadReplica('GET', path)).toBe(false))
  })
})

const appBehindReplicas = () => {
  const app = new Hono()
  app.use(
    '*',
    replicaReadRoutingMiddleware({
      DATABASE_URL: 'postgresql://app@127.0.0.1:1/club',
      DATABASE_READ_REPLICA_URLS: 'postgresql://reader@127.0.0.1:1/club',
    })
  )
  // A signed-out visitor's read of a page-password table: it writes nothing.
  app.get('/api/tables/members/records', (c) =>
    c.json({ records: [] }, 200, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' })
  )
  app.post('/api/tables/members/records', (c) => {
    noteWrite()
    return c.json({ id: 1 }, 201)
  })
  return app
}

const carriesMarker = (response: Response): boolean =>
  response.headers.get('sovrium-read-after') !== null ||
  response.headers.getSetCookie().some((cookie) => /read_after=/.test(cookie))

describe('the read-your-writes marker', () => {
  const saved = process.env['AUTH_SECRET']
  beforeAll(() => {
    process.env['AUTH_SECRET'] = 'a-test-secret-for-the-read-after-marker-0042'
  })
  afterAll(() => {
    if (saved === undefined) delete process.env['AUTH_SECRET']
    else process.env['AUTH_SECRET'] = saved
  })

  test('a request that wrote nothing gets none, and keeps its own caching headers', async () => {
    const answer = await appBehindReplicas().request('/api/tables/members/records', {
      headers: { cookie: 'sovrium_page_unlock_members=sealed' },
    })
    expect(answer.status).toBe(200)
    expect(carriesMarker(answer)).toBe(false)
    expect(answer.headers.get('cache-control')).toBe('private, no-store')
    expect(answer.headers.get('vary')).toBe('Cookie')
  })

  test('a request that wrote and succeeded gets one', async () => {
    const answer = await appBehindReplicas().request('/api/tables/members/records', {
      method: 'POST',
    })
    expect(answer.status).toBe(201)
    expect(carriesMarker(answer)).toBe(true)
  })
})
