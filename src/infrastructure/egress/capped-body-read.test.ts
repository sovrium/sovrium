/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readCapped } from './capped-body-read'
import { classifyEgressFailure, isKnownUnsent } from './egress-failure'

/** A 200 whose body sends one chunk and then fails as a reset connection would. */
const failingBody = (): Response =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([104, 105]))
      },
      pull(controller) {
        controller.error(Object.assign(new TypeError('socket closed'), { code: 'ECONNREFUSED' }))
      },
    })
  )

describe('readCapped', () => {
  test('reads a whole body under the cap', async () => {
    const read = await readCapped(new Response('hello'), 1024, 1000)
    expect(new TextDecoder().decode(read.body)).toBe('hello')
    expect(read.truncated).toBe(false)
  })

  // Milliseconds when the work grows with the body, minutes when it grows with its square.
  test('reads a body sent in 500,000 pieces in time with their number', async () => {
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        Array.from({ length: 500_000 }).forEach((_, i) =>
          controller.enqueue(new Uint8Array([i % 256]))
        )
        controller.close()
      },
    })
    const read = await readCapped(new Response(pieces), 1024 * 1024, 20_000)
    expect(read.truncated).toBe(false)
    expect(read.body).toHaveLength(500_000)
    expect(read.body[499_999]).toBe(499_999 % 256)
  }, 20_000)

  test('keeps only what the cap allows of a longer body', async () => {
    const read = await readCapped(new Response('hello'), 4, 1000)
    expect(new TextDecoder().decode(read.body)).toBe('hell')
    expect(read.truncated).toBe(true)
  })

  test('a body that fails after the status line rejects as sent, its kind kept', async () => {
    const failure = await readCapped(failingBody(), 1024, 1000).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(failure).toBeDefined()
    expect(classifyEgressFailure(failure)).toBe('connection')
    // Even a code that would read as "never connected" is sent once headers arrived.
    expect(isKnownUnsent(failure)).toBe(false)
  })

  test('a body past its deadline rejects as a sent timeout', async () => {
    const stalled = new Response(new ReadableStream<Uint8Array>({ pull: () => Bun.sleep(5000) }))
    const failure = await readCapped(stalled, 1024, 50).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(classifyEgressFailure(failure)).toBe('timeout')
    expect(isKnownUnsent(failure)).toBe(false)
  })
})
