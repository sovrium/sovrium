/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SystemReadFailedError } from '@/domain/errors/system-read-failed-error'
import { REFUSED_ENDPOINT } from '@/domain/kernel/url/endpoint-value'
import { pageEndpointReaders, planReaderOf } from './page-endpoint-readers'
import type { CallerReadSend } from './caller-read-dispatch'
import type { Context } from 'hono'

const contextOf = (url = 'http://app.test/page'): Context =>
  ({ req: { url } }) as unknown as Context

/** A sender answering each path by `answer`, recording what it was asked. */
const senderOf = (answer: (path: string) => { status: number; body: unknown }) => {
  const asked: { path: string; query: unknown }[] = []
  const send: CallerReadSend = (path, query) => {
    asked.push({ path, query })
    return Promise.resolve(answer(path))
  }
  return { send, asked }
}

const record = () => undefined
const reader = 'visitor'

describe('pageEndpointReaders', () => {
  test('reads rows, a page total and a record through the in-process sender', async () => {
    const { send, asked } = senderOf((path) =>
      path === '/api/runs/7'
        ? { status: 200, body: { run: { id: 7, title: 'Nightly' } } }
        : { status: 200, body: { items: [{ id: 1 }, { id: 2 }], pagination: { total: 9 } } }
    )
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    expect(await readers.fetchSystemRows('/api/runs?status=failed', 'items')).toEqual([
      { id: 1 },
      { id: 2 },
    ])
    expect((await readers.fetchSystemPage('/api/runs?status=failed', 'items')).total).toBe(9)
    expect(await readers.fetchSystemRecord('/api/runs/7', 'run')).toEqual({
      id: 7,
      title: 'Nightly',
    })
    // One read per address per request: the page read shared the rows read.
    expect(asked).toEqual([
      { path: '/api/runs', query: { status: ['failed'] } },
      { path: '/api/runs/7', query: {} },
    ])
  })

  test('a refusal or a redirect is no data; a server failure rejects', async () => {
    const { send } = senderOf((path) =>
      path === '/api/hidden' ? { status: 404, body: {} } : { status: 503, body: {} }
    )
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    expect(await readers.fetchSystemRecord('/api/hidden', undefined)).toBeUndefined()
    expect(await readers.fetchSystemRows('/api/hidden', 'items')).toEqual([])
    await expect(readers.fetchSystemRows('/api/broken', 'items')).rejects.toBeInstanceOf(
      SystemReadFailedError
    )
  })

  test('an endpoint on another origin is never read', async () => {
    const { send, asked } = senderOf(() => ({ status: 200, body: { items: [{ id: 1 }] } }))
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    expect(await readers.fetchSystemRows('https://elsewhere.example/api/x', 'items')).toEqual([])
    expect(await readers.fetchSystemRows('//elsewhere.example/api/x', 'items')).toEqual([])
    expect(asked).toEqual([])
  })

  test("only a route of the app's own API, where its endpoint says, is read", async () => {
    const { send, asked } = senderOf(() => ({ status: 200, body: { items: [{ id: 1 }] } }))
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    const elsewhere = [
      '/api/admin/forms/../users',
      '/api/admin/forms/%2e%2e/users',
      '/api/admin/forms/.%2E/users',
      '/api/admin/forms/./submissions',
      '/api/admin/forms/x\\..\\..\\auth',
      '/api/admin/forms/..',
      '/pricing',
      '/fn/report',
      'api/runs',
      '/api',
    ]
    for (const endpoint of elsewhere) {
      expect(await readers.fetchSystemRows(endpoint, 'items')).toEqual([])
      expect(await readers.fetchSystemRecord(endpoint, undefined)).toBeUndefined()
    }
    expect(asked).toEqual([])
    expect(
      await readers.fetchSystemRows('/api/admin/forms/caf%C3%A9.v2/submissions?x=..', 'items')
    ).toEqual([{ id: 1 }])
    expect(asked).toHaveLength(1)
  })

  test('an endpoint a filled-in value was refused for is never read', async () => {
    const { send, asked } = senderOf(() => ({ status: 200, body: { items: [{ id: 1 }] } }))
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    expect(await readers.fetchSystemRows(REFUSED_ENDPOINT, 'items')).toEqual([])
    expect(await readers.fetchSystemPage(REFUSED_ENDPOINT, 'items')).toEqual({ rows: [], total: 0 })
    expect(await readers.fetchSystemRecord(REFUSED_ENDPOINT, 'run')).toBeUndefined()
    expect(await readers.fetchSystemAnswer(REFUSED_ENDPOINT)).toBeUndefined()
    expect(asked).toEqual([])
  })

  test('an address holding a fragment, a space or a control character is never read', async () => {
    const { send, asked } = senderOf(() => ({ status: 200, body: { items: [{ id: 1 }] } }))
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    for (const endpoint of [
      '/api/runs#/../users',
      '/api/runs /x',
      '/api/runs\t/x',
      '/api/runs\u0000',
    ]) {
      expect(await readers.fetchSystemRows(endpoint, 'items')).toEqual([])
    }
    expect(asked).toEqual([])
  })

  test('a record read keeps the path the page declares', async () => {
    const { send, asked } = senderOf(() => ({ status: 200, body: { run: { id: 42 } } }))
    const readers = pageEndpointReaders(contextOf(), { send, record, reader })
    const template = '/api/runs/:runId'
    expect(await readers.fetchSystemRecord('/api/runs/42?expand=steps', 'run', template)).toEqual({
      id: 42,
    })
    expect(await readers.fetchSystemRecord('/api/runs/42/steps', 'run', template)).toBeUndefined()
    expect(await readers.fetchSystemRecord('/api/other/42', 'run', template)).toBeUndefined()
    expect(await readers.fetchSystemRecord('/api/runs/%2e%2e', 'run', template)).toBeUndefined()
    expect(asked.map(({ path }) => path)).toEqual(['/api/runs/42'])
  })

  test('a read made as a visitor never shares one made as a signed-in reader', async () => {
    const page = contextOf()
    const visitor = senderOf(() => ({ status: 200, body: { items: [] } }))
    const member = senderOf(() => ({ status: 200, body: { items: [{ id: 1 }] } }))
    const asVisitor = pageEndpointReaders(page, { ...visitor, record, reader: 'visitor' })
    const asMember = pageEndpointReaders(page, { ...member, record, reader: 'user:u-1' })
    expect(await asMember.fetchSystemRows('/api/runs', 'items')).toEqual([{ id: 1 }])
    expect(await asVisitor.fetchSystemRows('/api/runs', 'items')).toEqual([])
    expect(visitor.asked).toHaveLength(1)
    expect(member.asked).toHaveLength(1)
  })
})

/** A sender that never answers on its own, keeping the signal each read was sent with. */
const pendingSender = () => {
  const signals: AbortSignal[] = []
  const send: CallerReadSend = (_path, _query, signal) => {
    if (signal !== undefined) signals.push(signal)
    return new Promise(() => undefined)
  }
  return { send, signals }
}

describe('a page read follows its page', () => {
  test('once the page is abandoned, its read is given up at once and its request aborted', async () => {
    const { send, signals } = pendingSender()
    const page = new AbortController()
    const readers = pageEndpointReaders(contextOf(), {
      send,
      record,
      reader,
      abandoned: page.signal,
    })
    const read = readers.fetchSystemRows('/api/runs', 'items')
    page.abort('left')
    await expect(read).rejects.toBeInstanceOf(SystemReadFailedError)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
  })

  test('a page abandoned before it asks sends a read that is already given up', async () => {
    const { send, signals } = pendingSender()
    const page = new AbortController()
    page.abort('deadline')
    const readers = pageEndpointReaders(contextOf(), {
      send,
      record,
      reader,
      abandoned: page.signal,
    })
    await expect(readers.fetchSystemRows('/api/runs', 'items')).rejects.toBeInstanceOf(
      SystemReadFailedError
    )
    expect(signals[0]?.aborted).toBe(true)
  })

  test('a page that stops waiting arrives without its read, and the read goes on unaborted', async () => {
    const { send, signals } = pendingSender()
    const waitEnds = new AbortController()
    const readers = pageEndpointReaders(contextOf(), {
      send,
      record,
      reader,
      abandoned: new AbortController().signal,
      waitEnds: waitEnds.signal,
    })
    const read = readers.fetchSystemPage('/api/tables/orders/records', 'records')
    waitEnds.abort()
    const failure = await read.then(
      () => undefined,
      (error: unknown) => error
    )
    expect(failure).toBeInstanceOf(SystemReadFailedError)
    expect((failure as SystemReadFailedError).stillReading).toBe(true)
    // The read sent is left running, so the element asking the same rows once loaded joins it.
    expect(signals).toHaveLength(1)
    expect(signals[0]?.aborted).toBe(false)
  })

  test('a read asked once the page stopped waiting is never sent', async () => {
    const { send, signals } = pendingSender()
    const readers = pageEndpointReaders(contextOf(), {
      send,
      record,
      reader,
      abandoned: new AbortController().signal,
      waitEnds: AbortSignal.abort(),
    })
    const failure = await readers.fetchSystemPage('/api/tables/orders/records', 'records').then(
      () => undefined,
      (error: unknown) => error
    )
    expect((failure as SystemReadFailedError).stillReading).toBe(true)
    expect(signals).toHaveLength(0)
  })

  test('a page still served keeps its read waiting for the answer', async () => {
    const { send, signals } = pendingSender()
    const readers = pageEndpointReaders(contextOf(), {
      send,
      record,
      reader,
      abandoned: new AbortController().signal,
    })
    const read = readers.fetchSystemRows('/api/runs', 'items').then(() => 'answered')
    const raced = await Promise.race([read, new Promise((r) => setTimeout(() => r('waiting'), 5))])
    expect(raced).toBe('waiting')
    expect(signals[0]?.aborted).toBe(false)
  })
})

/** A config whose page lookup resolved `userId`'s session, or none. */
const resolvedAs = (userId: string | undefined) => ({
  resolvedSession: () => (userId === undefined ? undefined : ({ userId } as never)),
})

describe('planReaderOf', () => {
  const page = { req: { raw: { headers: new Headers() } } } as unknown as Context
  const reader = { userId: 'u-1' } as never
  /** A visitor's reader: still one of the page's own reads. */
  const VISITOR = { asVisitor: true, pageRead: true }

  test('a page drawn without a session reads as a visitor', () => {
    expect(planReaderOf(page, resolvedAs('u-1'), undefined)).toEqual(VISITOR)
  })

  test('a page reads as the session its own lookup resolved', () => {
    expect(planReaderOf(page, resolvedAs('u-1'), reader).session?.userId).toBe('u-1')
    expect(planReaderOf(page, resolvedAs('u-1'), reader).pageRead).toBe(true)
  })

  test('without a session of its own lookup to hand over, a page reads as a visitor', () => {
    expect(planReaderOf(page, resolvedAs(undefined), reader)).toEqual(VISITOR)
    expect(planReaderOf(page, {}, reader)).toEqual(VISITOR)
    expect(planReaderOf(page, resolvedAs('u-2'), reader)).toEqual(VISITOR)
  })
})
