/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono, type Context } from 'hono'
import { createEndedTokenMemory, createMcpRequestGate } from './request-gate'
import type { McpAuthOutcome } from './auth'
import type { McpBearerScreen } from '@/infrastructure/auth/better-auth/mcp-token-screen'

const challenge = () => new Response('{}', { status: 401 })
const served: McpAuthOutcome = { ok: true, caller: { role: 'member', userId: 'u1' } }

/** A gate over stubs, recording what it did in order; returns the status it answered. */
const run = async (
  screened: McpBearerScreen,
  options: {
    readonly headers?: Record<string, string>
    readonly addressFull?: boolean
    readonly outcome?: McpAuthOutcome
    readonly memory?: ReturnType<typeof createEndedTokenMemory>
    readonly accountSpent?: boolean
    readonly method?: 'POST' | 'GET'
  } = {}
) => {
  const steps: string[] = []
  const gate = createMcpRequestGate({
    authenticate: async () => {
      steps.push('check')
      return options.outcome ?? served
    },
    screen: async () => {
      steps.push('screen')
      return screened
    },
    countAddress: () => {
      steps.push('count')
      return options.addressFull === true ? 7 : undefined
    },
    endedTokens: options.memory ?? createEndedTokenMemory(),
    endedAnswer: async () => challenge(),
    accountBudget: {
      refusal: (_c, subject) => {
        steps.push(`budget:${subject ?? '-'}`)
        return options.accountSpent === true ? new Response('{}', { status: 429 }) : undefined
      },
      spend: (subject) => {
        steps.push(`spend:${subject ?? '-'}`)
      },
    },
  })
  const answer = async (c: Context) => {
    const outcome = await gate(c)
    return outcome.ok ? c.text('ok') : outcome.response
  }
  const app = new Hono().post('/mcp', answer).get('/mcp', answer)
  const method = options.method ?? 'POST'
  const response = await app.request('/mcp', { method, headers: options.headers ?? {} })
  return { steps, response }
}

const genuine: McpBearerScreen = {
  kind: 'genuine',
  token: 'tok',
  expiresAtSec: 4_000_000_000,
  subject: 'u1',
}

describe('the MCP door', () => {
  test('an API key is counted against its address before it is checked', async () => {
    const { steps } = await run({ kind: 'absent' }, { headers: { 'x-api-key': 'k' } })
    expect(steps).toEqual(['count', 'check'])
  })

  test('a request with no token is counted first', async () => {
    expect((await run({ kind: 'absent' })).steps).toEqual(['screen', 'count', 'check'])
  })

  test('a foreign token is screened, then counted, and never fully checked', async () => {
    const { steps, response } = await run({ kind: 'foreign', response: challenge() })
    expect(steps).toEqual(['screen', 'count'])
    expect(response.status).toBe(401)
  })

  test('past the ceiling, a foreign token gets the JSON-RPC rate refusal', async () => {
    const { response } = await run(
      { kind: 'foreign', response: challenge() },
      { addressFull: true }
    )
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('7')
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32_603, message: 'Rate limit exceeded' },
    })
  })

  test('a genuine token is never counted against its address, even when it is full', async () => {
    const { steps, response } = await run(genuine, { addressFull: true })
    expect(steps).toEqual(['screen', 'budget:u1', 'check'])
    expect(response.status).toBe(200)
  })

  test('a genuine token whose account spent its budget is refused before any read', async () => {
    const { steps, response } = await run(genuine, { accountSpent: true })
    expect(steps).toEqual(['screen', 'budget:u1'])
    expect(response.status).toBe(429)
  })

  test('a genuine token the full check refuses spends its account budget', async () => {
    const refused: McpAuthOutcome = { ok: false, response: challenge() }
    const { steps } = await run(genuine, { outcome: refused })
    expect(steps).toEqual(['screen', 'budget:u1', 'check', 'spend:u1'])
  })

  test('a served GET spends its account budget at the door; a served POST in its handler', async () => {
    expect((await run(genuine, { method: 'GET' })).steps).toEqual([
      'screen',
      'budget:u1',
      'check',
      'spend:u1',
    ])
    expect((await run(genuine)).steps).toEqual(['screen', 'budget:u1', 'check'])
  })

  test('an expired genuine token gets its challenge at once, uncounted', async () => {
    const { steps, response } = await run(
      { kind: 'answered', response: challenge() },
      { addressFull: true }
    )
    expect(steps).toEqual(['screen'])
    expect(response.status).toBe(401)
  })

  test('a genuine token found ended is answered from memory the next time', async () => {
    const memory = createEndedTokenMemory()
    const ended: McpAuthOutcome = { ok: false, response: challenge(), ended: true }
    expect((await run(genuine, { outcome: ended, memory })).steps).toEqual([
      'screen',
      'budget:u1',
      'check',
      'spend:u1',
    ])
    const again = await run(genuine, { memory })
    expect(again.steps).toEqual(['screen'])
    expect(again.response.status).toBe(401)
  })

  test('a refusal that is not an ended connection is not remembered', async () => {
    const memory = createEndedTokenMemory()
    await run(genuine, { outcome: { ok: false, response: challenge() }, memory })
    expect((await run(genuine, { memory })).steps).toEqual(['screen', 'budget:u1', 'check'])
  })
})

describe('createEndedTokenMemory', () => {
  test('forgets a token once it has expired', () => {
    const memory = createEndedTokenMemory()
    memory.remember('a', 100)
    expect(memory.holds('a', 99)).toBe(true)
    expect(memory.holds('a', 100)).toBe(false)
    expect(memory.holds('a', 50)).toBe(false)
  })

  test('drops the oldest entry past its capacity', () => {
    const memory = createEndedTokenMemory(2)
    memory.remember('a', 100)
    memory.remember('b', 100)
    memory.remember('c', 100)
    expect(memory.holds('a', 0)).toBe(false)
    expect(memory.holds('b', 0)).toBe(true)
    expect(memory.holds('c', 0)).toBe(true)
  })
})
