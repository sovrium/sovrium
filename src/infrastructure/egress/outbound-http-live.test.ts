/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { OutboundHttpLive } from './outbound-http-live'

/**
 * A request sent through the port is aborted when the fiber that sent it is
 * interrupted: what a cancelled automation run relies on to stop a step's
 * request in flight. Checked against a real loopback server that never
 * answers and records when its caller hangs up.
 */

const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND

let server: ReturnType<typeof Bun.serve> | undefined
let received = false
let closed = false

beforeAll(() => {
  process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      received = true
      request.signal.addEventListener('abort', () => {
        closed = true
      })
      return new Promise<Response>(() => undefined)
    },
  })
})

afterAll(() => {
  void server?.stop(true)
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
})

const until = async (condition: () => boolean, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (!condition() && Date.now() < deadline) {
    await Bun.sleep(10)
  }
  return condition()
}

describe('OutboundHttpLive', () => {
  test('interrupting the request aborts it: the server sees its caller hang up', async () => {
    const send = Effect.gen(function* () {
      const http = yield* OutboundHttp
      return yield* http.guardedFetch(
        `http://127.0.0.1:${String(server?.port ?? 0)}/slow-quote`,
        { method: 'POST', body: '{}' },
        { timeoutMs: 20_000, maxBodyBytes: 1024 }
      )
    }).pipe(Effect.provide(OutboundHttpLive))
    const fiber = Effect.runFork(send)
    expect(await until(() => received, 5000)).toBe(true)
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(await until(() => closed, 5000)).toBe(true)
  })
})
