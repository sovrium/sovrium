/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { closesOnTooBig, clientMessages } from './client-frame'

const socket = () => {
  const closed: { with?: readonly [number | undefined, string | undefined] } = {}
  return { closed, close: (code?: number, reason?: string) => void (closed.with = [code, reason]) }
}

const sparse = `[${Array(2100).fill('{"999":0}').join(',')}]`

const received = (data: unknown, env: Record<string, string> = {}) => {
  const taken: unknown[] = []
  const ws = socket()
  let pongs = 0
  clientMessages(env, { pong: () => (pongs += 1), take: (message) => taken.push(message) })(
    { data },
    ws
  )
  return { taken, pongs, closed: ws.closed.with }
}

describe('a message on a live connection', () => {
  test('an object is handed on, and anything else as no object at all', () => {
    expect(received('{"type":"typing"}').taken).toEqual([{ type: 'typing' }])
    expect(received('not JSON').taken).toEqual([{}])
    expect(received(new Uint8Array([1, 2])).taken).toEqual([{}])
  })

  test('a ping is answered, spelt either way', () => {
    expect(received('ping').pongs).toBe(1)
    expect(received('{"type":"ping"}').pongs).toBe(1)
    expect(received('{"type":"follow"}').pongs).toBe(0)
  })

  test('one longer than an API body may be closes the connection, handed to nobody', () => {
    const env = { API_BODY_LIMIT_BYTES: '20' }
    expect(received('{"type":"ping"}', env)).toMatchObject({ pongs: 1, closed: undefined })
    const over = received('{"type":"ping","n":"éé"}', env)
    expect(over).toEqual({ taken: [], pongs: 0, closed: [1009, 'message-too-big'] })
    expect(received(new Uint8Array(21), env).closed?.[0]).toBe(1009)
  })

  test('one listing too many objects keyed by high numbers alone closes it too', () => {
    expect(received(sparse).closed?.[0]).toBe(1009)
    const ws = socket()
    expect(closesOnTooBig({})(sparse, ws)).toBe(true)
    expect(closesOnTooBig({})('ping', socket())).toBe(false)
  })
})
