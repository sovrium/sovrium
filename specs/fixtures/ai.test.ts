/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { countDistinctChatRequests, traceHeaders, type AiTestRequest } from './ai'

function chat(content: string, overrides: Partial<AiTestRequest> = {}): AiTestRequest {
  const messages = [{ role: 'user', content }]
  return {
    timestamp: new Date().toISOString(),
    endpoint: '/v1/chat/completions',
    provider: 'openai',
    messages,
    body: { messages },
    headers: {},
    ...overrides,
  }
}

describe('countDistinctChatRequests', () => {
  test('is 0 for no request', () => {
    expect(countDistinctChatRequests([])).toBe(0)
  })

  test('counts the retries of one request once', () => {
    expect(
      countDistinctChatRequests([chat('Blocker 1'), chat('Blocker 1'), chat('Blocker 1')])
    ).toBe(1)
  })

  test('counts requests whose messages differ separately', () => {
    const requests = [
      chat('Blocker 1'),
      chat('Blocker 2'),
      chat('Blocker 1'),
      chat('Blocker 3'),
      chat('Blocker 2'),
    ]
    expect(countDistinctChatRequests(requests)).toBe(3)
  })

  test('tells apart requests whose system prompts differ', () => {
    const a = chat('same', {
      messages: [
        { role: 'system', content: 'A' },
        { role: 'user', content: 'same' },
      ],
    })
    const b = chat('same', {
      messages: [
        { role: 'system', content: 'B' },
        { role: 'user', content: 'same' },
      ],
    })
    expect(countDistinctChatRequests([a, b])).toBe(2)
  })

  test('falls back to the raw body when no message list was recorded', () => {
    const a = chat('x', { messages: undefined, body: { input: 'one' } })
    const b = chat('x', { messages: undefined, body: { input: 'two' } })
    expect(countDistinctChatRequests([a, b, a])).toBe(2)
  })
})

describe('traceHeaders', () => {
  test('is empty when the request carried no trace header', () => {
    const request = chat('hi', {
      headers: { authorization: 'Bearer t', 'content-type': 'application/json' },
    })
    expect(traceHeaders(request)).toEqual({})
  })

  test('picks out every trace and baggage header, whatever the vendor', () => {
    const request = chat('hi', {
      headers: {
        authorization: 'Bearer t',
        traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
        baggage: 'userId=alice',
        'x-b3-traceid': '80f198ee56343ba864fe8b2a57d3eff7',
        'uberctx-tenant': 'acme',
        'sentry-trace': 'abc-def-1',
      },
    })
    expect(Object.keys(traceHeaders(request)).toSorted()).toEqual([
      'baggage',
      'sentry-trace',
      'traceparent',
      'uberctx-tenant',
      'x-b3-traceid',
    ])
  })
})
