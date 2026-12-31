/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { withFetchStallTimeout, withFetchTimeout } from './with-fetch-timeout'

/**
 * Local HTTP server on an ephemeral port for the timeout tests. Bun's
 * built-in `Bun.serve` is the simplest way to exercise real fetch + abort
 * semantics without mocking — the helper is a thin wrapper around `fetch`,
 * so we want the actual abort behavior, not a mock.
 *
 * Routes:
 *   /fast → returns 200 immediately
 *   /slow → 200 OK after 2s (longer than every test's timeout)
 */
/**
 * The address every server here listens on AND every request dials. A server
 * bound on the wildcard (Bun's default) shares its port with another process
 * already listening on 127.0.0.1 at that number, and the request to 127.0.0.1
 * then reaches THAT process. A loopback bind refuses a taken port, so port 0
 * always yields one only this file answers on.
 */
const LOOPBACK = '127.0.0.1'

let server: { readonly port: number; readonly stop: () => void } | undefined

beforeAll(() => {
  const handle = Bun.serve({
    hostname: LOOPBACK,
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/moved') {
        return new Response(null, { status: 302, headers: { Location: '/fast' } })
      }
      if (url.pathname === '/slow') {
        await Bun.sleep(2000)
        return new Response('slow-ok', { status: 200 })
      }
      return new Response('fast-ok', { status: 200 })
    },
  })
  // Bun.serve types `port` as `number | undefined`; with port: 0 the runtime
  // always assigns a real port. Cast away the optional to keep the helper
  // type clean — if Bun ever returns undefined here, `server.port` becomes
  // 0 and the test will surface the failure clearly.
  server = { port: handle.port ?? 0, stop: () => handle.stop() }
})

afterAll(() => {
  server?.stop()
})

const url = (path: string) => `http://${LOOPBACK}:${server?.port ?? 0}${path}`

describe('withFetchTimeout', () => {
  test('resolves with the Response when the request completes before timeout', async () => {
    const response = await withFetchTimeout(url('/fast'), { method: 'GET' }, 5000)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('fast-ok')
  })

  test('does not follow a redirect unless the caller asks for it', async () => {
    const response = await withFetchTimeout(url('/moved'), { method: 'GET' }, 5000)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('/fast')
  })

  test('follows a redirect when the caller passes `redirect: follow`', async () => {
    const response = await withFetchTimeout(url('/moved'), { redirect: 'follow' }, 5000)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('fast-ok')
  })

  test('aborts and rejects when the request exceeds the timeout', async () => {
    let caught: unknown
    try {
      await withFetchTimeout(url('/slow'), { method: 'GET' }, 50)
    } catch (error) {
      caught = error
    }
    // Bun's fetch rejects an aborted request with a DOMException-shaped
    // error whose name is 'AbortError' or 'TimeoutError' depending on the
    // Bun version. We check the discriminator most stable across versions.
    expect(caught).toBeDefined()
    if (caught instanceof Error) {
      expect(caught.name === 'AbortError' || caught.name === 'TimeoutError').toBe(true)
    }
  })

  test('sends through an injected fetch, keeping the deadline and the manual redirect', async () => {
    const seen: { redirect?: RequestRedirect; signal?: AbortSignal | null } = {}
    const stub = (_input: RequestInfo | URL, init?: RequestInit) => {
      Object.assign(seen, { redirect: init?.redirect, signal: init?.signal })
      // Never answers on its own: only the helper's deadline can end it.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    await expect(
      withFetchTimeout('http://stub.test/', {}, 30, { fetchImpl: stub })
    ).rejects.toThrow('aborted')
    expect(seen.redirect).toBe('manual')
    expect(seen.signal?.aborted).toBe(true)
  })

  test('forwards method, headers, body to fetch', async () => {
    // The global `fetch` the production branch calls, answered in process: what
    // this proves is what the helper hands `fetch`, so no socket is opened and
    // nothing can answer in its place.
    const sent = spyOn(globalThis, 'fetch').mockImplementation((async (
      input: RequestInfo | URL,
      init?: RequestInit
    ) => {
      const request = new Request(input, init)
      return Response.json({
        method: request.method,
        xCustom: request.headers.get('x-custom'),
        body: await request.text(),
      })
    }) as typeof fetch)
    try {
      const response = await withFetchTimeout(
        'http://echo.test/',
        {
          method: 'POST',
          headers: { 'X-Custom': 'value' },
          body: JSON.stringify({ ok: true }),
        },
        5000
      )
      const body = (await response.json()) as { method: string; xCustom: string; body: string }
      expect(sent).toHaveBeenCalledTimes(1)
      expect(body.method).toBe('POST')
      expect(body.xCustom).toBe('value')
      expect(body.body).toBe('{"ok":true}')
    } finally {
      sent.mockRestore()
    }
  })
})

/**
 * A body of `chunks` 1 KB chunks, `gapMs` apart; `/stall` then stops sending
 * for longer than any test waits, with the headers long since delivered.
 */
const trickle = (chunks: number, gapMs: number, stallAfter: boolean) =>
  new ReadableStream<Uint8Array>({
    async start(controller) {
      await Array.from({ length: chunks }).reduce<Promise<void>>(async (previous) => {
        await previous
        controller.enqueue(new Uint8Array(1024))
        await Bun.sleep(gapMs)
      }, Promise.resolve())
      if (stallAfter) await Bun.sleep(5000)
      controller.close()
    },
  })

describe('withFetchStallTimeout', () => {
  const streaming = Bun.serve({
    hostname: LOOPBACK,
    port: 0,
    fetch(req) {
      const { pathname } = new URL(req.url)
      return new Response(trickle(5, 60, pathname === '/stall'), { status: 200 })
    },
  })
  afterAll(() => streaming.stop(true))
  const streamUrl = (path: string) => `http://${LOOPBACK}:${streaming.port ?? 0}${path}`

  test('reads a body that keeps progressing, even past the stall window in total', async () => {
    // 5 chunks x 60 ms = ~300 ms in total, never more than 60 ms between two.
    const bytes = await withFetchStallTimeout(
      streamUrl('/slow'),
      {},
      200,
      async (response) => (await response.arrayBuffer()).byteLength
    )
    expect(bytes).toBe(5 * 1024)
  })

  test('aborts a body that stops arriving after the headers', async () => {
    const started = Date.now()
    const outcome = await withFetchStallTimeout(streamUrl('/stall'), {}, 200, (response) =>
      response.arrayBuffer()
    ).then(
      () => 'resolved',
      (error: unknown) => (error instanceof Error ? error.name : String(error))
    )
    expect(['AbortError', 'TimeoutError']).toContain(outcome)
    // The stall is 5 s; aborting well before it proves the deadline fired.
    expect(Date.now() - started).toBeLessThan(2000)
  })

  test('keeps the status and headers of the response it hands to read', async () => {
    const status = await withFetchStallTimeout(url('/fast'), {}, 1000, async (response) => {
      await response.text()
      return response.status
    })
    expect(status).toBe(200)
  })

  test('hands read the final url, after a followed redirect', async () => {
    const finalUrl = await withFetchStallTimeout(url('/moved'), {}, 1000, async (response) => {
      await response.text()
      return response.url
    })
    expect(finalUrl).toBe(url('/fast'))
  })
})
