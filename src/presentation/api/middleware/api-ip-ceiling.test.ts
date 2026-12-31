/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  SELF_DISPATCH_ENV_KEY,
  STATIC_BUILD_MARK,
} from '@/application/ports/services/app-self-dispatch'
import { isIngestRequest } from '@/infrastructure/logging/ingest-request-scope'
import {
  admitDataPageAtCeiling,
  apiIpCeilingAheadOfAdmission,
  applyApiIpCeiling,
  isMcpEndpointRequest,
  mcpAddressCounterOf,
} from './api-ip-ceiling'
import type { App } from '@/domain/models/app'

const sentryReceivingApp = {
  name: 'receiver',
  automations: [
    {
      name: 'ingest-errors',
      triggers: [{ type: 'webhook', protocol: 'sentry' }],
      actions: [],
    },
  ],
} as unknown as App

/** A server with the ceiling, Better Auth's namespace and the Sentry envelope route. */
const serverWithIngest = () => {
  const hono = applyApiIpCeiling(new Hono(), sentryReceivingApp, false)
  hono.on(['POST', 'GET'], '/api/auth/*', (c) => c.json({ ingest: isIngestRequest(c.req.raw) }))
  hono.post('/api/:project/envelope', (c) => c.json({ ingest: isIngestRequest(c.req.raw) }))
  return hono
}

describe('the Sentry envelope exemption from the per-address ceiling', () => {
  test('exempts a POST to the envelope path of a project', async () => {
    const response = await serverWithIngest().request('/api/42/envelope', { method: 'POST' })
    expect(await response.json()).toEqual({ ingest: true })
  })

  test('does not exempt the same path under a namespace another route answers', async () => {
    const response = await serverWithIngest().request('/api/auth/envelope', { method: 'POST' })
    expect(await response.json()).toEqual({ ingest: false })
  })
})

describe("the ceiling on a form's own path", () => {
  const formApp = {
    name: 'studio',
    forms: [{ name: 'feedback', path: '/feedback' }],
  } as unknown as App

  test('is mounted on the path and on every address under it', async () => {
    const hono = applyApiIpCeiling(new Hono(), formApp, true, () => 2)
    hono.get('/feedback', (c) => c.text('form'))
    hono.get('/feedback/results', (c) => c.text('results'))
    const statuses = [
      (await hono.request('/feedback')).status,
      (await hono.request('/feedback/results')).status,
      (await hono.request('/feedback/results')).status,
    ]
    expect(statuses).toEqual([200, 200, 429])
  })

  test('counts only the result pages among the GETs of an app without auth', async () => {
    const hono = applyApiIpCeiling(new Hono(), formApp, false, () => 1)
    hono.get('/feedback', (c) => c.text('form'))
    hono.get('/feedback/result/:token', (c) => c.text('result'))
    hono.get('/forms/:name/result/:token', (c) => c.text('result'))
    const statuses = [
      (await hono.request('/feedback')).status,
      (await hono.request('/feedback')).status,
      (await hono.request('/feedback/result/abc')).status,
      (await hono.request('/forms/feedback/result/abc')).status,
    ]
    expect(statuses).toEqual([200, 200, 200, 429])
  })
})

/** A data page behind a ceiling of two requests per address. */
const dataPage = () => {
  const hono = applyApiIpCeiling(new Hono(), { name: 'notices' } as unknown as App, false, () => 2)
  hono.get('/notices', (c) => admitDataPageAtCeiling(c, hono) ?? c.text('notices'))
  return hono
}

describe('a page the static build writes is no address', () => {
  test('a page the build dispatches, carrying its in-process mark, is neither counted nor refused', async () => {
    const hono = dataPage()
    const build = { [SELF_DISPATCH_ENV_KEY]: STATIC_BUILD_MARK }
    const statuses = await Promise.all(
      [1, 2, 3, 4].map(async () => (await hono.request('/notices', {}, build)).status)
    )
    expect(statuses).toEqual([200, 200, 200, 200])
    // … and spent nothing of the ceiling: an addressless request is still allowed its two.
    expect((await hono.request('/notices')).status).toBe(200)
  })

  test('a request with no address and no mark is still counted, under the fallback key', async () => {
    const hono = dataPage()
    const statuses = [
      (await hono.request('/notices')).status,
      (await hono.request('/notices')).status,
      (await hono.request('/notices')).status,
    ]
    expect(statuses).toEqual([200, 200, 429])
  })

  test('a mark a header claims is no mark', async () => {
    const hono = dataPage()
    const claimed = { headers: { 'x-sovrium-self-dispatch': 'build' } }
    const statuses = [
      (await hono.request('/notices', claimed)).status,
      (await hono.request('/notices', claimed)).status,
      (await hono.request('/notices', claimed)).status,
    ]
    expect(statuses).toEqual([200, 200, 429])
  })
})

/** An `/api/*` ceiling of 2 with the MCP endpoint mounted under it, counting only when asked. */
const mcpUnderApi = () => {
  const hono = applyApiIpCeiling(new Hono(), { name: 'mcp-app' } as unknown as App, true, () => 2)
  const count = mcpAddressCounterOf(hono, '/api/mcp')
  hono.post('/api/mcp', (c) => {
    const retryAfter = c.req.header('x-count') === 'yes' ? count(c) : undefined
    return retryAfter === undefined ? c.text('ok') : c.text('refused', 429)
  })
  hono.get('/api/other', (c) => c.text('ok'))
  return hono
}

describe('the MCP endpoint counts its own requests', () => {
  test('a request to the mount the endpoint does not count spends nothing of the ceiling', async () => {
    const hono = mcpUnderApi()
    const uncounted = await Promise.all(
      [1, 2, 3, 4].map(async () => (await hono.request('/api/mcp', { method: 'POST' })).status)
    )
    expect(uncounted).toEqual([200, 200, 200, 200])
    expect((await hono.request('/api/other')).status).toBe(200)
  })

  test('the requests it counts share the one budget with the API, each counted once', async () => {
    const hono = mcpUnderApi()
    const counted = { method: 'POST', headers: { 'x-count': 'yes' } }
    expect((await hono.request('/api/mcp', counted)).status).toBe(200)
    expect((await hono.request('/api/other')).status).toBe(200)
    expect((await hono.request('/api/mcp', counted)).status).toBe(429)
    expect((await hono.request('/api/other')).status).toBe(429)
  })

  test('a method the endpoint does not answer is no MCP call: the ceiling counts it', async () => {
    const hono = mcpUnderApi()
    hono.put('/api/mcp', (c) => c.text('ok'))
    expect(await statusesOf(hono, '/api/mcp', { method: 'PUT' })).toEqual([200, 200, 429])
  })

  test('an MCP call is a method the endpoint answers at its exact path', async () => {
    const probe = new Hono()
    probe.all('*', (c) => c.text(String(isMcpEndpointRequest(c, '/mcp'))))
    const at = async (method: string, path: string): Promise<string> =>
      (await probe.request(path, { method })).text()
    const answered = await Promise.all(
      ['POST', 'GET', 'DELETE', 'PUT', 'OPTIONS'].map(async (method) => at(method, '/mcp'))
    )
    expect(answered).toEqual(['true', 'true', 'true', 'false', 'false'])
    expect(await at('POST', '/mcp/')).toBe('false')
  })
})

/** The statuses of three identical requests, one after the other. */
const statusesOf = async (hono: Hono, path: string, init: RequestInit): Promise<number[]> => [
  (await hono.request(path, init)).status,
  (await hono.request(path, init)).status,
  (await hono.request(path, init)).status,
]

describe('the ceiling ahead of the admission line', () => {
  const studioApp = {
    name: 'studio',
    forms: [{ name: 'feedback', path: '/feedback' }],
    automations: [
      {
        name: 'collect-logs',
        triggers: [{ type: 'webhook', protocol: 'otlp-logs' }],
        actions: [],
      },
    ],
  } as unknown as App

  /** The link ahead of the line, then the mounts behind it, two requests a window. */
  const serverAhead = () => {
    const hono = new Hono()
    hono.use('*', apiIpCeilingAheadOfAdmission(hono, studioApp))
    applyApiIpCeiling(hono, studioApp, true, () => 2)
    hono.post('/feedback', (c) => c.text('sent'))
    hono.post('/v1/logs', (c) => c.text('ingested'))
    hono.post('/elsewhere', (c) => c.text('posted'))
    hono.get('/elsewhere', (c) => c.text('read'))
    return hono
  }

  const withCookie = { cookie: 'better-auth.session_token=any-value' }

  test('counts a write off the API that carries a credential, whatever its value', async () => {
    const statuses = await statusesOf(serverAhead(), '/elsewhere', {
      method: 'POST',
      headers: withCookie,
    })
    expect(statuses).toEqual([200, 200, 429])
  })

  test('counts a form post once, though the form mount behind the line counts it too', async () => {
    const statuses = await statusesOf(serverAhead(), '/feedback', {
      method: 'POST',
      headers: withCookie,
    })
    expect(statuses).toEqual([200, 200, 429])
  })

  test('leaves a read, a write with no credential and a log batch to what follows', async () => {
    const hono = serverAhead()
    expect(await statusesOf(hono, '/elsewhere', { headers: withCookie })).toEqual([200, 200, 200])
    expect(await statusesOf(hono, '/elsewhere', { method: 'POST' })).toEqual([200, 200, 200])
    const batch = { method: 'POST', headers: { authorization: 'Bearer sender-key' } }
    expect(await statusesOf(hono, '/v1/logs', batch)).toEqual([200, 200, 200])
  })
})
