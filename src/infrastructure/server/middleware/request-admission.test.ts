/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { holdAdmissionTurn } from '@/application/ports/contracts/admission-turn'
import { markApiTimingCaller } from '@/application/ports/contracts/api-timing-caller'
import { busyPageHtml } from '../busy-page'
import { makeServerState } from '../server-state'
import { heldTurn, requestAdmissionMiddleware } from './request-admission'
import type { ScreenedAdmission } from '@/application/ports/contracts/screened-admission'
import type { Context } from 'hono'

/** An app working on one request at a time, none waiting, whose `/api/held` and `/held` wait for `release`. */
const busyApp = (env: Record<string, string> = {}, screened?: ScreenedAdmission<Context>) => {
  const gate: { release: () => void } = { release: () => undefined }
  const held = new Promise<void>((resolve) => {
    gate.release = resolve
  })
  const app = new Hono()
    .use(
      '*',
      requestAdmissionMiddleware(
        makeServerState(),
        {
          SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
          SOVRIUM_MAX_QUEUED_REQUESTS: '0',
          ...env,
        },
        screened === undefined ? [] : [screened]
      )
    )
    // The session extraction's mark, as the API's resolves it: only a real session.
    .use('/api/*', async (c, next) => {
      if ((c.req.header('cookie') ?? '').includes('session_token=valid')) {
        markApiTimingCaller(c, true)
      }
      await next()
    })
    .get('/api/held', async (c) => {
      await held
      return c.json({ ok: true })
    })
    .get('/api/tables/orders/records', (c) => c.json({ records: [] }))
    .post('/api/automations/:name/webhook', (c) => c.json({ ok: true }, 202))
    .post('/v1/logs', (c) => c.json({}))
    .all('/mcp', (c) => c.json({ ok: true }))
    .get('/api/health', (c) => c.json({ status: 'ok' }))
    .get('/orders', (c) => c.html('<p>orders</p>'))
    .get('/logo.png', (c) => c.body('png'))
    // A live answer that never ends: an event stream, an export written as it is read.
    .get('/api/stream', () => new Response(new ReadableStream({ start: () => undefined })))
    .get('/api/fails', () => {
      throw new Error('the route failed')
    })
    .onError((_error, c) => c.json({ error: 'failed' }, 500))
  return { app, release: () => gate.release() }
}

describe('request admission middleware', () => {
  test('past capacity an API read is answered busy with the envelope, and the health probe still answers', async () => {
    const { app, release } = busyApp()
    const first = app.request('/api/held')
    const refused = await app.request('/api/tables/orders/records')
    expect(refused.status).toBe(503)
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(1)
    expect(refused.headers.get('cache-control')).toBe('no-store')
    expect(await refused.json()).toMatchObject({
      success: false,
      error: 'busy',
      code: 'SERVICE_UNAVAILABLE',
    })
    expect((await app.request('/api/health')).status).toBe(200)
    release()
    expect((await first).status).toBe(200)
    expect((await app.request('/api/tables/orders/records')).status).toBe(200)
  })

  test('a refused page load is the busy page; refused again, it offers Try again', async () => {
    const { app, release } = busyApp()
    const first = app.request('/api/held')
    const refused = await app.request('/orders')
    expect(refused.status).toBe(503)
    const html = await refused.text()
    expect(html).toContain('This app is busy right now.')
    expect(html).toMatch(/It will try again in \d+ seconds\./)
    expect(html).toContain('http-equiv="refresh"')
    const cookie = refused.headers.get('set-cookie') ?? ''
    expect(cookie).toContain('sovrium-busy-tries=1')
    const again = await app.request('/orders', { headers: { Cookie: 'sovrium-busy-tries=1' } })
    const second = await again.text()
    expect(second).toContain('Try again')
    expect(second).not.toContain('http-equiv="refresh"')
    release()
    await first
    const served = await app.request('/orders', { headers: { Cookie: 'sovrium-busy-tries=2' } })
    expect(served.status).toBe(200)
    expect(served.headers.get('set-cookie')).toContain('Max-Age=0')
  })

  test('API answers carry Server-Timing only when the operator turns it on', async () => {
    const signedIn = { headers: { cookie: 'better-auth.session_token=valid' } }
    const off = busyApp()
    off.release()
    expect(
      (await off.app.request('/api/tables/orders/records', signedIn)).headers.get('server-timing')
    ).toBeNull()
    const on = busyApp({ SOVRIUM_API_SERVER_TIMING: 'on' })
    on.release()
    const timed = (await on.app.request('/api/tables/orders/records', signedIn)).headers.get(
      'server-timing'
    )
    expect(timed).toMatch(/^queue;dur=[\d.]+, db;dur=[\d.]+, total;dur=[\d.]+$/)
  })

  test('a visitor’s API answer carries no Server-Timing, the operator’s setting on', async () => {
    const on = busyApp({ SOVRIUM_API_SERVER_TIMING: 'on' })
    on.release()
    expect(
      (await on.app.request('/api/tables/orders/records')).headers.get('server-timing')
    ).toBeNull()
  })

  test('a credential that signs nobody in gets no Server-Timing, the operator’s setting on', async () => {
    const on = busyApp({ SOVRIUM_API_SERVER_TIMING: 'on' })
    on.release()
    const madeUp: readonly Record<string, string>[] = [
      { cookie: 'better-auth.session_token=made-up' },
      { authorization: 'Bearer made-up' },
      { 'x-api-key': 'made-up' },
    ]
    for (const headers of madeUp) {
      const answer = await on.app.request('/api/tables/orders/records', { headers })
      expect(answer.headers.get('server-timing')).toBeNull()
    }
  })

  test('a public webhook waiting at a full line keeps its place: the page load is refused', async () => {
    const { app, release } = busyApp({ SOVRIUM_MAX_QUEUED_REQUESTS: '1' })
    const first = app.request('/api/held')
    const webhook = app.request('/api/automations/delivery/webhook', { method: 'POST' })
    await Bun.sleep(5)
    const page = await app.request('/orders')
    expect(page.status).toBe(503)
    release()
    expect((await webhook).status).toBe(202)
    await first
  })

  test('a log batch with a bearer gives its place to a page load', async () => {
    const { app, release } = busyApp({ SOVRIUM_MAX_QUEUED_REQUESTS: '1' })
    const first = app.request('/api/held')
    const logs = app.request('/v1/logs', {
      method: 'POST',
      headers: { authorization: 'Bearer ingest-key' },
    })
    await Bun.sleep(5)
    const page = app.request('/orders')
    expect((await logs).status).toBe(503)
    release()
    expect((await page).status).toBe(200)
    await first
  })

  test('a screened route waits where its screen ranks it, or is refused before the line', async () => {
    const verdicts: Record<string, Awaited<ReturnType<ScreenedAdmission<Context>['screen']>>> = {
      signed: { _tag: 'ranked', place: 'own-action', write: true },
      unsigned: { _tag: 'ranked', place: 'page-load', write: false },
      spent: { _tag: 'refused', response: new Response(null, { status: 429 }) },
    }
    const screened: ScreenedAdmission<Context> = {
      matches: (c) => c.req.path === '/mcp',
      screen: async (c) => verdicts[c.req.header('x-token') ?? ''] ?? verdicts['unsigned']!,
    }
    const { app, release } = busyApp({ SOVRIUM_MAX_QUEUED_REQUESTS: '1' }, screened)
    const first = app.request('/api/held')
    // Refused ahead of the line, while the instance is busy, taking no place.
    const spent = await app.request('/mcp', { method: 'POST', headers: { 'x-token': 'spent' } })
    expect(spent.status).toBe(429)
    // A signed call keeps its place against a signed-in reader's read.
    const signed = app.request('/mcp', { method: 'POST', headers: { 'x-token': 'signed' } })
    await Bun.sleep(5)
    const read = await app.request('/api/tables/orders/records', {
      headers: { cookie: 'better-auth.session_token=valid' },
    })
    expect(read.status).toBe(503)
    release()
    expect((await signed).status).toBe(200)
    await first
  })

  test('an unsigned screened call gives its place to a signed-in reader', async () => {
    const screened: ScreenedAdmission<Context> = {
      matches: (c) => c.req.path === '/mcp',
      screen: async () => ({ _tag: 'ranked', place: 'page-load', write: false }),
    }
    const { app, release } = busyApp({ SOVRIUM_MAX_QUEUED_REQUESTS: '1' }, screened)
    const first = app.request('/api/held')
    const unsigned = app.request('/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer made-up' },
    })
    await Bun.sleep(5)
    const read = app.request('/api/tables/orders/records', {
      headers: { cookie: 'better-auth.session_token=valid' },
    })
    expect((await unsigned).status).toBe(503)
    release()
    expect((await read).status).toBe(200)
    await first
  })

  test('the Try again form reads the same address, its query carried as escaped fields', () => {
    const html = busyPageHtml(new URL('http://localhost/orders?q=%22a%22&page=2'), 5, true)
    expect(html).toContain('<form method="get">')
    expect(html).not.toContain('action=')
    expect(html).toContain('name="q" value="&#34;a&#34;"')
    expect(html).toContain('name="page" value="2"')
  })

  test('the Try again form never sends the reader to another site', () => {
    for (const address of [
      'http://localhost//other.example/x',
      'http://localhost/\\other.example/x',
    ]) {
      const html = busyPageHtml(new URL(address), 5, true)
      expect(html).not.toContain('action=')
      expect(html).not.toContain('other.example')
    }
  })

  test('a refused file is the plain busy answer: no busy page, no refusal counted', async () => {
    const { app, release } = busyApp()
    const first = app.request('/api/held')
    const refused = await app.request('/logo.png')
    expect(refused.status).toBe(503)
    expect(refused.headers.get('retry-after')).not.toBeNull()
    expect(refused.headers.get('set-cookie')).toBeNull()
    expect(await refused.json()).toMatchObject({ error: 'busy', code: 'SERVICE_UNAVAILABLE' })
    release()
    await first
  })

  test('a streamed answer gives its turn back at its first byte, however long it stays open', async () => {
    const { app, release } = busyApp()
    release()
    const open = await app.request('/api/stream')
    expect(open.status).toBe(200)
    // The stream is still open; with one request at work at most, the next is admitted.
    expect((await app.request('/api/tables/orders/records')).status).toBe(200)
    expect((await app.request('/api/stream')).status).toBe(200)
    expect((await app.request('/orders')).status).toBe(200)
    await open.body?.cancel()
  })

  test('a route that throws gives its turn back', async () => {
    const { app, release } = busyApp()
    release()
    expect((await app.request('/api/fails')).status).toBe(500)
    expect((await app.request('/api/tables/orders/records')).status).toBe(200)
  })
})

describe('heldTurn', () => {
  test('gives the turn back once the middleware and every hold have released it', () => {
    const left = { count: 0 }
    const turn = heldTurn(() => {
      left.count += 1
    })
    const release = turn.hold()
    turn.release()
    expect(left.count).toBe(0)
    release()
    release()
    expect(left.count).toBe(1)
    // A hold taken once the turn is gone holds nothing.
    turn.hold()()
    expect(left.count).toBe(1)
  })
})

/** One request at work at most, `queued` waiting, and the queue's figures to read. */
const lineApp = (env: Record<string, string> = {}) => {
  const state = makeServerState()
  const gate = Promise.withResolvers<void>()
  const holds: (() => void)[] = []
  const app = new Hono()
    .use(
      '*',
      requestAdmissionMiddleware(state, {
        SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
        SOVRIUM_MAX_QUEUED_REQUESTS: '4',
        ...env,
      })
    )
    .get('/api/held', async (c) => {
      await gate.promise
      return c.json({ ok: true })
    })
    // A page sent in parts: its turn held past its first byte, until its stream ends.
    .get('/parts', (c) => {
      holds.push(holdAdmissionTurn(c))
      return new Response(new ReadableStream({ start: () => undefined }))
    })
    .get('/orders', (c) => c.html('<p>orders</p>'))
    .post('/api/tables/orders/records', (c) => c.json({ ok: true }, 201))
  const figures = () => state.requestAdmission.queue?.figures()
  return { app, figures, release: () => gate.resolve(), holds }
}

describe('admission and a turn held past the first byte', () => {
  test('a route holding its turn keeps the next request waiting until it releases it', async () => {
    const { app, figures, holds } = lineApp()
    const open = await app.request('/parts')
    expect(open.status).toBe(200)
    const next = app.request('/orders')
    await Bun.sleep(5)
    expect(figures()?.queued['page-load']).toBe(1)
    holds.forEach((release) => release())
    expect((await next).status).toBe(200)
    await open.body?.cancel()
  })
})

describe('admission and the idle guard', () => {
  test('a page load waiting in line leaves it when the guard answers in its place', async () => {
    const { app, figures, release } = lineApp()
    const first = app.request('/api/held')
    await Bun.sleep(1)
    const cut = new AbortController()
    const waiting = app.request('/orders', {}, { idleCut: cut.signal })
    await Bun.sleep(5)
    expect(figures()?.queued['page-load']).toBe(1)
    cut.abort()
    expect((await waiting).status).toBe(499)
    // It left the line: nobody is admitted later for it, and it is no refusal.
    expect(figures()?.queued['page-load']).toBe(0)
    expect(figures()?.refused['page-load']).toBe(0)
    release()
    await first
  })

  test('a body-less read waits at most until just before the guard’s deadline; a write waits on', async () => {
    const { app, figures, release } = lineApp({
      SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '1',
      API_TIMEOUT_MS: '30000',
    })
    const first = app.request('/api/held')
    await Bun.sleep(1)
    const page = app.request('/orders')
    const write = app.request('/api/tables/orders/records', {
      method: 'POST',
      headers: { cookie: 'better-auth.session_token=valid' },
    })
    const refused = await page
    expect(refused.status).toBe(503)
    expect(await refused.text()).toContain('This app is busy right now.')
    expect(figures()?.refused['page-load']).toBe(1)
    // The write is still in line, its own wait bounded by the API deadline.
    expect(figures()?.queued['own-action']).toBe(1)
    release()
    await first
    expect((await write).status).toBe(201)
  })
})
