/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AiTestRequest } from '../../fixtures/ai'
import type { Subprocess } from 'bun'

/**
 * The set-up starts the real server and waits for it to answer.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

/**
 * Self-test of the mock AI server's request recording: it boots the real
 * server on an ephemeral port, sends provider calls the way the engine does,
 * and reads them back through `/test/requests`.
 */

const SERVER = join(import.meta.dir, 'server.ts')
const TEST_ID = 'headers-self-test'

const state: { child?: Subprocess<'ignore', 'pipe', 'pipe'>; base?: string } = {}

const readyPort = async (child: Subprocess<'ignore', 'pipe', 'pipe'>): Promise<number> => {
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  const read = async (seen: string): Promise<number> => {
    const match = seen.match(/READY port=(\d+)/)
    if (match) {
      reader.releaseLock()
      return Number(match[1])
    }
    const { value, done } = await reader.read()
    if (done) throw new Error(`mock AI server exited before READY: ${seen}`)
    return read(seen + decoder.decode(value))
  }
  return read('')
}

beforeAll(async () => {
  const child = Bun.spawn(['bun', 'run', SERVER], {
    env: { ...process.env, AI_TEST_PORT: '0' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  state.child = child
  state.base = `http://127.0.0.1:${await readyPort(child)}`
})

const recorded = async (): Promise<readonly AiTestRequest[]> => {
  const res = await fetch(`${state.base}/test/requests`, { headers: { 'X-Test-Id': TEST_ID } })
  const data = (await res.json()) as { requests: AiTestRequest[] }
  return data.requests
}

describe('mock AI server records request headers', () => {
  afterAll(() => {
    state.child?.kill()
  })

  test('an OpenAI chat call is recorded with every header it carried, names lower-cased', async () => {
    await fetch(`${state.base}/test/requests`, {
      method: 'DELETE',
      headers: { 'X-Test-Id': TEST_ID },
    })
    const res = await fetch(`${state.base}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TEST_ID}`,
        'Content-Type': 'application/json',
        Traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
      },
      body: JSON.stringify({ model: 'gpt-4o', messages: [{ role: 'user', content: 'Hello' }] }),
    })
    expect(res.status).toBe(200)
    const requests = await recorded()
    expect(requests).toHaveLength(1)
    expect(requests[0]?.headers['authorization']).toBe(`Bearer ${TEST_ID}`)
    expect(requests[0]?.headers['content-type']).toBe('application/json')
    expect(requests[0]?.headers['traceparent']).toBe(
      '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01'
    )
  })

  test('concurrent calls each keep their own headers', async () => {
    await fetch(`${state.base}/test/requests`, {
      method: 'DELETE',
      headers: { 'X-Test-Id': TEST_ID },
    })
    const send = (n: number): Promise<Response> =>
      fetch(`${state.base}/v1/messages`, {
        method: 'POST',
        headers: {
          'x-api-key': TEST_ID,
          'content-type': 'application/json',
          'x-probe': String(n),
        },
        body: JSON.stringify({
          model: 'claude',
          max_tokens: 16,
          messages: [{ role: 'user', content: `probe ${n}` }],
        }),
      })
    await Promise.all([1, 2, 3, 4, 5].map(send))
    const requests = await recorded()
    expect(requests).toHaveLength(5)
    const pairs = requests.map((r) => [r.userMessage, r.headers['x-probe']])
    expect(pairs.every(([message, probe]) => message === `probe ${probe}`)).toBe(true)
  })
})
