/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bodyArrival } from './request-body-arrival'
import { readAheadOf, watchRequestBody, type BodyEnd } from './request-body-watch'
import type { RequestBodyRule } from '@/application/ports/contracts/request-body-rule'

const TEXT = 'Dredging log of the east basin'
const never = new AbortController().signal

/** A watched post whose parts are sent by the test, and what its watcher was told. */
const watchedPost = () => {
  const control: { stream?: ReadableStreamDefaultController<Uint8Array> } = {}
  const told: { bytes: number; ends: BodyEnd[] } = { bytes: 0, ends: [] }
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      control.stream = controller
    },
  })
  const { request, release } = watchRequestBody(
    new Request('http://harbour.test/api/tables/notes/records', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
    }),
    {
      part: (bytes) => {
        told.bytes += bytes
      },
      ended: (how) => {
        told.ends = [...told.ends, how]
      },
    }
  )
  return {
    ...{ request, release, told },
    send: (text: string) => control.stream?.enqueue(new TextEncoder().encode(text)),
    end: () => control.stream?.close(),
    breakOff: () => control.stream?.error(new Error('the client went')),
  }
}

describe('a watched body read ahead of its route', () => {
  test('is still read whole by the route, each byte told of once', async () => {
    const { request, told, send, end } = watchedPost()
    const ahead = readAheadOf(request)
    send(TEXT.slice(0, 8))
    expect((await ahead?.next())?.byteLength).toBe(8)
    send(TEXT.slice(8))
    end()
    expect(await request.text()).toBe(TEXT)
    expect(told).toEqual({ bytes: TEXT.length, ends: ['complete'] })
  })

  test('hands on every piece read ahead as one part', async () => {
    const { request, send } = watchedPost()
    const ahead = readAheadOf(request)
    for (const letter of TEXT) {
      send(letter)
      await ahead?.next()
    }
    const first = await request.body?.getReader().read()
    expect(new TextDecoder().decode(first?.value)).toBe(TEXT)
  })

  test('is judged whatever pieces it comes in, and left whole', async () => {
    const { request, send, end } = watchedPost()
    const rule: RequestBodyRule = { kind: 'held', maxBytes: 64, json: true, urlEncoded: false }
    const arrival = bodyArrival(request, rule, never)
    const sent = JSON.stringify({ note: TEXT })
    for (const letter of sent) send(letter)
    end()
    expect(await arrival).toBe('arrived')
    expect(await request.json()).toEqual({ note: TEXT })
  })

  test('takes its turn past the limit of a file, the route reading on from the first byte', async () => {
    const { request, send, end } = watchedPost()
    const arrival = bodyArrival(request, { kind: 'file', awaitedBytes: 8 }, never)
    send(TEXT.slice(0, 12))
    expect(await arrival).toBe('arrived')
    send(TEXT.slice(12))
    end()
    expect(await request.text()).toBe(TEXT)
  })

  test('its sender leaving while it is awaited is told apart', async () => {
    const { request, send } = watchedPost()
    const gone = new AbortController()
    send(TEXT)
    const arrival = bodyArrival(request, { kind: 'file', awaitedBytes: 1024 }, gone.signal)
    gone.abort()
    expect(await arrival).toBe('gone')
  })

  test('breaking off is told once, and reaches the route', async () => {
    const { request, told, send, breakOff } = watchedPost()
    const ahead = readAheadOf(request)
    send(TEXT)
    await ahead?.next()
    breakOff()
    expect(
      await ahead?.next().then(
        () => 'read',
        () => 'failed'
      )
    ).toBe('failed')
    expect(told.ends).toEqual(['broken'])
    expect(
      await request.text().then(
        () => 'read',
        () => 'failed'
      )
    ).toBe('failed')
  })

  test('let go, it fails rather than ends', async () => {
    const { request, release, send } = watchedPost()
    send(TEXT)
    await readAheadOf(request)?.next()
    release()
    expect(
      await request.text().then(
        () => 'read',
        () => 'failed'
      )
    ).toBe('failed')
  })
})

describe('a request with nothing to watch', () => {
  test('is handed back as it is, with nothing to read ahead', () => {
    const request = new Request('http://harbour.test/api/health')
    const watched = watchRequestBody(request, { part: () => undefined, ended: () => undefined })
    expect(watched.request).toBe(request)
    expect(readAheadOf(request)).toBeUndefined()
  })
})
