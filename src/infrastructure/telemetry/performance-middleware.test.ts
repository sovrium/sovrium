/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { createRequestTraceMiddleware, isHealthProbe } from './performance-middleware'
import { currentRequestTrace } from './request-trace-context'

describe('isHealthProbe', () => {
  test('GET and HEAD /api/health are probes', () => {
    expect(isHealthProbe('GET', '/api/health')).toBe(true)
    expect(isHealthProbe('HEAD', '/api/health')).toBe(true)
  })

  test('another method, or another path, is not', () => {
    expect(isHealthProbe('POST', '/api/health')).toBe(false)
    expect(isHealthProbe('GET', '/api/health/extra')).toBe(false)
    expect(isHealthProbe('GET', '/api/healthz')).toBe(false)
    expect(isHealthProbe('GET', '/robots.txt')).toBe(false)
  })
})

/** Answers whether the handler ran inside a trace box. */
const answer = (): Response =>
  new Response(currentRequestTrace() === undefined ? 'untraced' : 'traced')

/**
 * An app behind the middleware at a sample ratio of 1 (traces only, so nothing
 * is exported), whose routes answer whether they ran inside a trace box.
 */
const tracedApp = () => {
  const app = new Hono()
  app.use('*', createRequestTraceMiddleware({ traceSampleRatio: 1 }))
  app.on(['GET', 'HEAD', 'POST'], '/api/health', answer)
  app.get('/robots.txt', answer)
  return app
}

describe('createRequestTraceMiddleware — the health route', () => {
  test('a health probe is never sampled, whatever its query string', async () => {
    const app = tracedApp()
    expect(await (await app.request('/api/health')).text()).toBe('untraced')
    expect(await (await app.request('/api/health?probe=db')).text()).toBe('untraced')
  })

  test('the next real request is still sampled', async () => {
    const app = tracedApp()
    await app.request('/api/health')
    expect(await (await app.request('/robots.txt')).text()).toBe('traced')
  })

  test('another method on the same path is sampled', async () => {
    const app = tracedApp()
    expect(await (await app.request('/api/health', { method: 'POST' })).text()).toBe('traced')
  })
})
