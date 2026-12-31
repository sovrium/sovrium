/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getBunServer, getConnInfo } from '@hono/bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { buildBunServeOptions } from './bun-listener'
import { originalRequestOf, recordRebuiltRequest } from './request-originals'

/**
 * Whether this process can reach a listener over IPv6 loopback. Some hosts
 * drop connects to `[::1]` (a CI runner's network filter), so the IPv6
 * client-address cases run only where the probe answers; elsewhere they are
 * skipped, counted, with one line saying why.
 */
const probeIpv6Loopback = async (): Promise<boolean> => {
  const server = Bun.serve({ hostname: '::', port: 0, fetch: () => new Response('ok') })
  try {
    await fetch(`http://[::1]:${String(server.port)}/`, { signal: AbortSignal.timeout(1000) })
    return true
  } catch {
    return false
  } finally {
    void server.stop(true)
  }
}

const ipv6Loopback = await probeIpv6Loopback()
if (!ipv6Loopback) {
  console.warn(
    "IPv6 loopback [::1] is unreachable from this process (the runner's network filter, IPAddressDeny with no ::1/128 allow); IPv6 client-address cases skipped."
  )
}

/**
 * An app whose routes read what the server tells them about their request:
 * the client address (`getConnInfo`, what the rate limiters and a form's
 * stored submission read), and a per-request timeout, as a route stretching
 * its own connection does.
 */
const addressApp = () => {
  const app = new Hono()
  app.all('/ip', async (c) => {
    if (c.req.method !== 'GET') await c.req.text()
    return c.json({ address: getConnInfo(c).remote.address ?? null })
  })
  app.post('/stretch', async (c) => {
    await c.req.text()
    getBunServer<{ readonly timeout: (request: Request, seconds: number) => void }>(c)?.timeout(
      c.req.raw,
      42
    )
    return c.text('stretched')
  })
  return app
}

describe('the server the app is handed answers for the request Bun received', () => {
  const live: { server?: ReturnType<typeof Bun.serve> } = {}

  beforeAll(() => {
    live.server = Bun.serve(
      buildBunServeOptions(addressApp(), 0, '::', 1024 * 1024) as Parameters<typeof Bun.serve>[0]
    )
  })

  afterAll(() => {
    void live.server?.stop(true)
  })

  const addressSeen = async (host: string, init: RequestInit): Promise<string | null> => {
    const response = await fetch(`http://${host}:${String(live.server?.port)}/ip`, init)
    return ((await response.json()) as { address: string | null }).address
  }

  test('a request with a body keeps its client address, as one without does', async () => {
    const withoutBody = await addressSeen('127.0.0.1', { method: 'GET' })
    const withBody = await addressSeen('127.0.0.1', { method: 'POST', body: 'reading=412' })
    expect(withoutBody).not.toBeNull()
    expect(withBody).not.toBeNull()
    expect(withBody).toBe(withoutBody)
    // A listener on '::' may report the IPv4-mapped form, `::ffff:127.0.0.1`.
    expect(withBody?.endsWith('127.0.0.1')).toBe(true)
  })

  test.skipIf(!ipv6Loopback)(
    'a request with a body keeps its client address over IPv6 loopback',
    async () => {
      expect(await addressSeen('[::1]', { method: 'GET' })).toBe('::1')
      expect(await addressSeen('[::1]', { method: 'POST', body: 'reading=412' })).toBe('::1')
    }
  )

  test.skipIf(!ipv6Loopback)(
    'two clients posting a body are told apart, never folded into one address',
    async () => {
      const loopbackV4 = await addressSeen('127.0.0.1', { method: 'POST', body: 'reading=412' })
      const loopbackV6 = await addressSeen('[::1]', { method: 'POST', body: 'reading=412' })
      expect(loopbackV4).not.toBeNull()
      expect(loopbackV6).toBe('::1')
      expect(loopbackV4).not.toBe(loopbackV6)
    }
  )
})

describe("a route's own connection time reaches the request Bun received", () => {
  test('server.timeout on the handed request lands on the original one', async () => {
    const calls: { request: Request; seconds: number }[] = []
    const fakeServer = {
      port: 0,
      hostname: '127.0.0.1',
      timeout: (request: Request, seconds: number) => calls.push({ request, seconds }),
      requestIP: () => null,
    }
    const { fetch: serve } = buildBunServeOptions(addressApp(), 0, '127.0.0.1', 1024 * 1024)
    const original = new Request('http://127.0.0.1/stretch', {
      method: 'POST',
      body: 'reading=412',
    })
    const response = await serve(original, fakeServer)
    expect(await response.text()).toBe('stretched')
    const stretched = calls.filter(({ seconds }) => seconds === 42)
    expect(stretched).toHaveLength(1)
    expect(stretched[0]?.request).toBe(original)
  })
})

describe('originalRequestOf', () => {
  test('follows every rebuild back to the request Bun received', () => {
    const received = new Request('http://127.0.0.1/a')
    const rebuilt = recordRebuiltRequest(new Request('http://127.0.0.1/b'), received)
    const watched = recordRebuiltRequest(new Request('http://127.0.0.1/c'), rebuilt)
    expect(originalRequestOf(watched)).toBe(received)
    expect(originalRequestOf(received)).toBe(received)
  })
})
