/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bodyArrival } from './request-body-arrival'
import type { RequestBodyRule } from '@/application/ports/contracts/request-body-rule'

const file = (awaitedBytes: number): RequestBodyRule => ({ kind: 'file', awaitedBytes })

const held = (
  maxBytes: number,
  counts: { readonly json?: boolean; readonly urlEncoded?: boolean } = {}
): RequestBodyRule => ({ kind: 'held', maxBytes, json: true, urlEncoded: false, ...counts })

const never = new AbortController().signal

/** A list of `count` objects leaving out 999 numbers each: over the bound from 2,100 of them. */
const sparse = (count: number): string => `[${Array(count).fill('{"999":0}').join(',')}]`

const posted = (body: string, headers: Record<string, string> = {}): Request =>
  new Request('http://harbour.test/api/tables/notes/records', { method: 'POST', body, headers })

/** A body of unknown length whose chunks arrive when `send` is called, then `end`. */
const arrivingBody = () => {
  const control: { stream?: ReadableStreamDefaultController<Uint8Array> } = {}
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      control.stream = controller
    },
  })
  const request = new Request('http://harbour.test/api/tables/notes/records', {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/json' },
  })
  return {
    request,
    send: (text: string) => control.stream?.enqueue(new TextEncoder().encode(text)),
    end: () => control.stream?.close(),
  }
}

const settledYet = async (pending: Promise<unknown>): Promise<boolean> => {
  const state = { settled: false }
  void pending.then(() => (state.settled = true))
  await Bun.sleep(10)
  return state.settled
}

describe('a file of unknown length', () => {
  test('within the limit, it is awaited until it has arrived, and the route still reads it whole', async () => {
    const { request, send, end } = arrivingBody()
    expect(request.headers.get('content-length')).toBeNull()
    send('{"fields":{"note":"Dredging log')
    const arrival = bodyArrival(request, file(1024), new AbortController().signal)
    expect(await settledYet(arrival)).toBe(false)
    send(' of the east basin"}}')
    end()
    expect(await arrival).toBe('arrived')
    expect(await request.json()).toEqual({ fields: { note: 'Dredging log of the east basin' } })
  })

  test('past the limit, it is read no further and takes its turn at once, still whole for the route', async () => {
    const { request, send, end } = arrivingBody()
    const arrival = bodyArrival(request, file(8), new AbortController().signal)
    send('0123456789')
    expect(await arrival).toBe('arrived')
    send('abcdef')
    end()
    expect(await request.text()).toBe('0123456789abcdef')
  })

  test('its sender leaving before it arrives is told apart', async () => {
    const { request, send } = arrivingBody()
    const gone = new AbortController()
    send('{"fields":')
    const arrival = bodyArrival(request, file(1024), gone.signal)
    gone.abort()
    expect(await arrival).toBe('gone')
  })

  test('on a route that streams its body to storage, it takes its turn on arrival', async () => {
    const { request, send } = arrivingBody()
    send('the first bytes of a long recording')
    expect(await bodyArrival(request, file(1024), new AbortController().signal, true)).toBe(
      'arrived'
    )
  })
})

describe('a body that is no file', () => {
  test('at its limit it passes and the route reads it whole; one byte more is refused', async () => {
    const text = JSON.stringify({ note: 'x'.repeat(500) })
    const request = posted(text)
    expect(await bodyArrival(request, held(text.length), never)).toBe('arrived')
    expect(await request.text()).toBe(text)
    expect(await bodyArrival(posted(text), held(text.length - 1), never)).toBe('refused')
  })

  test('one declaring more than its limit is refused unread', async () => {
    const { request } = arrivingBody()
    request.headers.set('content-length', '4096')
    expect(await bodyArrival(request, held(1024), never)).toBe('refused')
  })

  test('one sent in chunks is refused at the byte that passes the limit, the rest never awaited', async () => {
    const { request, send } = arrivingBody()
    const arrival = bodyArrival(request, held(16), never)
    send('{"note":"')
    expect(await settledYet(arrival)).toBe(false)
    send('Dredging log')
    expect(await arrival).toBe('refused')
  })

  test('it is awaited whole even where the route streams its files', async () => {
    const { request, send, end } = arrivingBody()
    const arrival = bodyArrival(request, held(1024), never, true)
    send('{"note":1')
    expect(await settledYet(arrival)).toBe(false)
    send('}')
    end()
    expect(await arrival).toBe('arrived')
  })

  test('its objects may leave out numbers up to the bound, whatever its label', async () => {
    const limit = held(1024 * 1024)
    expect(await bodyArrival(posted(sparse(2099)), limit, never)).toBe('arrived')
    expect(await bodyArrival(posted(sparse(2100)), limit, never)).toBe('refused')
    const plain = posted(sparse(2100), { 'content-type': 'text/plain' })
    expect(await bodyArrival(plain, limit, never)).toBe('refused')
    expect(await bodyArrival(posted(sparse(2100)), held(1024 * 1024, { json: false }), never)).toBe(
      'arrived'
    )
  })

  test('a text cut short is judged on what it held', async () => {
    expect(await bodyArrival(posted('{"999":'.repeat(2100)), held(1024 * 1024), never)).toBe(
      'refused'
    )
  })

  test('the values of a URL-encoded post are counted with their escapes undone', async () => {
    const body = new URLSearchParams({ _ids: '["1"]', _data: sparse(2100) }).toString()
    const rule = held(1024 * 1024, { urlEncoded: true })
    expect(await bodyArrival(posted(body), rule, never)).toBe('refused')
    expect(await bodyArrival(posted(body), held(1024 * 1024), never)).toBe('arrived')
  })

  test('a file is never counted', async () => {
    expect(await bodyArrival(posted(sparse(2100)), file(1024 * 1024), never)).toBe('arrived')
  })

  test('its sender leaving is told apart, and a body that breaks off is left to its route', async () => {
    const { request, send } = arrivingBody()
    const gone = new AbortController()
    send('{"note":')
    const arrival = bodyArrival(request, held(1024), gone.signal)
    gone.abort()
    expect(await arrival).toBe('gone')

    const broken = new Request('http://harbour.test/', {
      method: 'POST',
      body: new ReadableStream({ pull: (controller) => controller.error(new Error('cut')) }),
    })
    expect(await bodyArrival(broken, held(1024), never)).toBe('arrived')
  })

  test('a request with no body has nothing to judge', async () => {
    expect(await bodyArrival(new Request('http://harbour.test/'), held(0), never)).toBe('arrived')
  })
})
