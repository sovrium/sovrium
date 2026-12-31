/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { buildBunServeOptions } from '@/infrastructure/server/bun-listener'
import { applyApiIpCeiling } from './api-ip-ceiling'
import { getRequestRateLimitKey, getRequestStoredIp } from './client-ip'
import type { App } from '@/domain/models/app'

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
 * Through the real listener (the idle guard watching each body, the request
 * rebuilt around it), a route reads the address a form submission stores and
 * the key every per-address limit counts under, after reading its body as a
 * form submission does.
 */
const submissionApp = (app: Hono = new Hono()) => {
  app.post('/forms/contact', async (c) => {
    await c.req.text()
    return c.json({ stored: getRequestStoredIp(c) ?? null, key: getRequestRateLimitKey(c) })
  })
  return app
}

describe('a request with a body keeps its client address through the listener', () => {
  const live: { server?: ReturnType<typeof Bun.serve> } = {}

  beforeAll(() => {
    live.server = Bun.serve(
      buildBunServeOptions(submissionApp(), 0, '::', 1024 * 1024) as Parameters<typeof Bun.serve>[0]
    )
  })

  afterAll(() => {
    void live.server?.stop(true)
  })

  const submitFrom = async (host: string): Promise<{ stored: string | null; key: string }> => {
    const response = await fetch(`http://${host}:${String(live.server?.port)}/forms/contact`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=Ada&message=Hello',
    })
    return (await response.json()) as { stored: string | null; key: string }
  }

  test.skipIf(!ipv6Loopback)('a form submission stores the address it came from', async () => {
    const seen = await submitFrom('[::1]')
    expect(seen.stored).toBe('::1')
  })

  test.skipIf(!ipv6Loopback)(
    'two clients posting a body are counted under two keys, not the shared fallback',
    async () => {
      const v6 = await submitFrom('[::1]')
      const v4 = await submitFrom('127.0.0.1')
      expect(v6.key).not.toBe('127.0.0.1')
      expect(v4.stored).not.toBe(v6.stored)
      expect(v4.key).not.toBe(v6.key)
    }
  )
})

const PEER_A = '203.0.113.7'
const PEER_B = '198.51.100.9'

/** A Bun server stand-in: each request Bun "received" answers with its own peer. */
const fakeServer = () => {
  const peers = new WeakMap<Request, string>()
  return {
    peers,
    server: {
      hostname: '0.0.0.0',
      port: 3000,
      requestIP: (request: Request) => {
        const address = peers.get(request)
        return address === undefined ? null : { address, family: 'IPv4', port: 50_000 }
      },
      timeout: () => undefined,
    },
  }
}

const postAs = (
  handler: ReturnType<typeof buildBunServeOptions>['fetch'],
  fake: ReturnType<typeof fakeServer>,
  address: string
): Promise<Response> => {
  const request = new Request('http://localhost:3000/forms/contact', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'name=Ada&message=Hello',
  })
  fake.peers.set(request, address)
  return handler(request, fake.server)
}

/**
 * The listener's handler, called directly with a stand-in for Bun's server
 * whose `requestIP` answers per request object, as Bun's does per connection.
 * No socket is opened, so this runs on every host, including one whose
 * network filter drops every connect to a second address of the machine. What
 * it proves is everything below the socket: the idle guard and the URL rebuild
 * hand the app a NEW request, the server the app is given maps that request
 * back to the one Bun received, and the key is read from that one.
 */
describe('two peers keep two client-address keys below the socket', () => {
  test('a body-carrying request from each peer is stored and keyed on its own address', async () => {
    const { fetch: handler } = buildBunServeOptions(submissionApp(), 0, '0.0.0.0', 1024 * 1024)
    const fake = fakeServer()
    const first = (await (await postAs(handler, fake, PEER_A)).json()) as {
      stored: string | null
      key: string
    }
    const second = (await (await postAs(handler, fake, PEER_B)).json()) as {
      stored: string | null
      key: string
    }
    expect(first).toEqual({ stored: PEER_A, key: PEER_A })
    expect(second).toEqual({ stored: PEER_B, key: PEER_B })
    expect(first.key).not.toBe(second.key)
  })

  test('a peer that spent its budget is refused, and the next peer is not', async () => {
    const ceiling = 30
    const app = submissionApp(
      applyApiIpCeiling(new Hono(), { name: 'studio' } as unknown as App, false, () => ceiling)
    )
    const { fetch: handler } = buildBunServeOptions(app, 0, '0.0.0.0', 1024 * 1024)
    const fake = fakeServer()
    const spent: number[] = []
    for (let i = 0; i < ceiling; i++) spent.push((await postAs(handler, fake, PEER_A)).status)
    expect(spent.filter((status) => status === 429)).toEqual([])
    expect((await postAs(handler, fake, PEER_A)).status).toBe(429)
    expect((await postAs(handler, fake, PEER_B)).status).not.toBe(429)
  })
})
