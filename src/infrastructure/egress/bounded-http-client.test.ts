/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { HttpClient, type HttpClientError } from 'effect/http'
import {
  boundedHttpClientLayer,
  EgressPolicy,
  EgressTimeoutError,
  resolveEgressPolicy,
  type EgressRequestPolicy,
} from './bounded-http-client'

// A local endpoint per behaviour: one that never answers, one that redirects,
// and one that fails transiently a counted number of times before answering.
const state = { flaky: 0 }

const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/slow') {
      await Bun.sleep(2000)
      return new Response('late')
    }
    if (pathname === '/redirect') {
      return new Response(null, { status: 302, headers: { location: '/landed' } })
    }
    if (pathname === '/landed') return new Response('landed')
    if (pathname === '/flaky') {
      state.flaky += 1
      return state.flaky < 3 ? new Response('busy', { status: 503 }) : new Response('ok')
    }
    return new Response('ok')
  },
})

const base = `http://127.0.0.1:${String(server.port)}`

beforeAll(() => {
  state.flaky = 0
})

afterAll(() => {
  void server.stop(true)
})

const get = (path: string, policy: EgressRequestPolicy = {}) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    return yield* client.get(`${base}${path}`)
  }).pipe(Effect.provideService(EgressPolicy, policy), Effect.provide(boundedHttpClientLayer()))

describe('resolveEgressPolicy', () => {
  test('a request policy wins over the layer defaults, which win over the module defaults', () => {
    expect(resolveEgressPolicy({ timeoutMs: 5 }, { requestTimeoutMs: 10, retry: false })).toEqual({
      timeoutMs: 5,
      retry: false,
      redirect: 'manual',
    })
    expect(resolveEgressPolicy({}, {})).toEqual({
      timeoutMs: 120_000,
      retry: true,
      redirect: 'manual',
    })
  })
})

describe('boundedHttpClientLayer', () => {
  test('fails with a typed timeout when the headers miss the deadline', async () => {
    const result = await Effect.runPromise(Effect.result(get('/slow', { timeoutMs: 50 })))
    expect(result._tag).toBe('Failure')
    if (result._tag !== 'Failure') return
    const error: HttpClientError.HttpClientError = result.failure
    expect(error.reason._tag).toBe('TransportError')
    const cause = error.reason._tag === 'TransportError' ? error.reason.cause : undefined
    expect(cause).toBeInstanceOf(EgressTimeoutError)
  })

  test('does not follow a redirect unless the request asks to', async () => {
    const manual = await Effect.runPromise(get('/redirect'))
    expect(manual.status).toBe(302)
    const followed = await Effect.runPromise(get('/redirect', { redirect: 'follow' }))
    expect(followed.status).toBe(200)
  })

  test('re-sends a request that answered a transient status, and not one that may not be retried', async () => {
    state.flaky = 0
    const once = await Effect.runPromise(get('/flaky', { retry: false }))
    expect(once.status).toBe(503)
    state.flaky = 0
    const retried = await Effect.runPromise(get('/flaky'))
    expect(retried.status).toBe(200)
    expect(state.flaky).toBe(3)
  })
})
