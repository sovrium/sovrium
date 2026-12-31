/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { inProcessAnswer, type InProcessOrigin } from './in-process-hop'

const OWN = new URL('https://app.invalid/api/hook')

const origin = (send: InProcessOrigin['send']): InProcessOrigin => ({
  isOwn: (url) => url.origin === OWN.origin,
  send,
})

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('inProcessAnswer', () => {
  test('a handler observing the signal stops when the deadline passes', async () => {
    let ticks = 0
    let stoppedBy: unknown = undefined
    const working = origin(async (_url, init) => {
      const { signal } = init
      // A handler that works in steps and checks its request's signal between them.
      while (signal?.aborted !== true) {
        ticks += 1
        await sleep(5)
      }
      stoppedBy = signal.reason
      return new Response('too late')
    })

    const rejection = await inProcessAnswer(working, OWN, {}, 30).catch((error: unknown) => error)
    expect((rejection as Error).name).toBe('TimeoutError')

    await sleep(20)
    const ticksAfterStop = ticks
    await sleep(40)
    expect(ticks).toBe(ticksAfterStop)
    expect((stoppedBy as Error).name).toBe('TimeoutError')
  })

  test('the hop rejects with TimeoutError even when the handler rejects on the abort', async () => {
    const rejecting = origin(
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('handler gave up')))
        })
    )
    const rejection = await inProcessAnswer(rejecting, OWN, {}, 10).catch((error: unknown) => error)
    expect((rejection as Error).name).toBe('TimeoutError')
  })

  test('an answer in time is returned and its signal is never aborted', async () => {
    let seen: AbortSignal | undefined = undefined
    const quick = origin((_url, init) => {
      seen = init.signal ?? undefined
      return Promise.resolve(new Response('ok'))
    })
    const response = await inProcessAnswer(quick, OWN, { method: 'POST' }, 20)
    expect(await response.text()).toBe('ok')
    await sleep(40)
    expect(seen).toBeDefined()
    expect((seen as AbortSignal | undefined)?.aborted).toBe(false)
  })

  test('the request is handed over as given, with the signal added', async () => {
    let received: readonly (readonly [string, string | undefined, boolean])[] = []
    const recording = origin((url, init) => {
      received = [...received, [url.href, init.method, init.signal instanceof AbortSignal]]
      return Promise.resolve(new Response(null, { status: 204 }))
    })
    const response = await inProcessAnswer(recording, OWN, { method: 'PUT' }, 1000)
    expect(response.status).toBe(204)
    expect(received).toEqual([[OWN.href, 'PUT', true]])
  })
})
