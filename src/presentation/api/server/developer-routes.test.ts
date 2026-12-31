/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber } from 'effect'
import { Hono } from 'hono'
import { trackBackgroundRun } from '@/infrastructure/automations/background-runs'
import { setupBackgroundRunsRoute } from './developer-routes'

/**
 * Every variable the gate reads, cleared before each test so the shell running
 * the suite cannot open or close it (a container sets `HOSTNAME`, which is
 * still read as the bind host).
 */
const ENV_KEYS = [
  'NODE_ENV',
  'BASE_URL',
  'SOVRIUM_ALLOW_INSECURE',
  'SOVRIUM_BIND_HOST',
  'HOSTNAME',
  'TRUSTED_PROXY_HOPS',
  'SOVRIUM_LISTEN_UNIX',
] as const
const saved: Partial<Record<(typeof ENV_KEYS)[number], string>> = {}

beforeEach(() => {
  ENV_KEYS.forEach((key) => {
    saved[key] = process.env[key]
    delete process.env[key]
  })
  process.env.NODE_ENV = 'development'
})

afterEach(() => {
  ENV_KEYS.forEach((key) => {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
  })
})

/** The route, then what any unknown address answers behind it. */
const request = (): Promise<Response> =>
  Promise.resolve(
    setupBackgroundRunsRoute(new Hono())
      .get('*', (c) => c.html('<html>not found</html>', 404))
      .request('/test/background-runs')
  )

/** Assert the closed answer: the next route's not-found, nothing of the count. */
const expectClosed = async (): Promise<void> => {
  const res = await request()
  expect(res.status).toBe(404)
  expect(res.headers.get('Cache-Control')).toBeNull()
  const body = await res.text()
  expect(body).toBe('<html>not found</html>')
  expect(body).not.toContain('inFlight')
}

describe('GET /test/background-runs', () => {
  test('Given nothing in flight on a developer server, When asked, Then answer a count of 0 and nothing else', async () => {
    const res = await request()

    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ inFlight: 0 })
  })

  test('Given a background run still going, When asked, Then count it; once it ends, Then count 0 again', async () => {
    const gate = await Effect.runPromise(Deferred.make<void>())
    const fiber = Effect.runFork(trackBackgroundRun('record-event', Deferred.await(gate)))
    await Effect.runPromise(Effect.yieldNow)

    expect(await (await request()).json()).toEqual({ inFlight: 1 })

    await Effect.runPromise(Deferred.succeed(gate, undefined))
    await Effect.runPromise(Fiber.join(fiber))
    expect(await (await request()).json()).toEqual({ inFlight: 0 })
  })

  test('Given NODE_ENV=production on loopback, When asked, Then pass on to what any unknown address answers', async () => {
    process.env.NODE_ENV = 'production'
    await expectClosed()
  })

  test('Given a public origin with NODE_ENV unset, When asked, Then pass on to what any unknown address answers', async () => {
    delete process.env.NODE_ENV
    process.env.BASE_URL = 'https://app.example.com'
    await expectClosed()
  })

  test('Given a public origin with SOVRIUM_ALLOW_INSECURE set, When asked, Then still pass on', async () => {
    delete process.env.NODE_ENV
    process.env.BASE_URL = 'https://app.example.com'
    process.env.SOVRIUM_ALLOW_INSECURE = '1'
    await expectClosed()
  })

  test('Given a wildcard bind with no BASE_URL, When asked, Then pass on', async () => {
    delete process.env.NODE_ENV
    process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
    await expectClosed()
  })

  test('Given a loopback bind behind a declared reverse proxy and no BASE_URL, When asked, Then pass on', async () => {
    delete process.env.NODE_ENV
    process.env.TRUSTED_PROXY_HOPS = '1'
    await expectClosed()
  })

  test('Given a Unix socket listener and no BASE_URL, When asked, Then pass on', async () => {
    delete process.env.NODE_ENV
    process.env.SOVRIUM_LISTEN_UNIX = '/run/sovrium/app.sock'
    await expectClosed()
  })

  test('Given a gate opened at registration, When the environment closes it later, Then the next request is closed', async () => {
    const app = setupBackgroundRunsRoute(new Hono()).get('*', (c) => c.text('next', 404))
    expect((await app.request('/test/background-runs')).status).toBe(200)

    process.env.NODE_ENV = 'production'
    expect((await app.request('/test/background-runs')).status).toBe(404)
  })
})
