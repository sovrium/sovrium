/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  agentFactsChatRequestSchema,
  agentFactsChatResponseSchema,
  agentFactSchema,
  agentFactsRecallResponseSchema,
} from './agents'

describe('agentFactsChatRequestSchema', () => {
  test('parses a chat request with only a message', () => {
    const request = decodeOrThrow(agentFactsChatRequestSchema)({ message: 'Hello agent' })
    expect(request.message).toBe('Hello agent')
    expect(request.sessionId).toBeUndefined()
  })

  test('parses a chat request with an optional sessionId', () => {
    const request = decodeOrThrow(agentFactsChatRequestSchema)({
      message: 'Continue please',
      sessionId: 'sess_1',
    })
    expect(request.sessionId).toBe('sess_1')
  })

  test('rejects a missing message', () => {
    expect(() => decodeOrThrow(agentFactsChatRequestSchema)({ sessionId: 'sess_1' })).toThrow()
  })

  test('rejects a non-string message', () => {
    expect(() => decodeOrThrow(agentFactsChatRequestSchema)({ message: 123 })).toThrow()
  })
})

describe('agentFactsChatResponseSchema', () => {
  test('parses a chat response with actions', () => {
    const response = decodeOrThrow(agentFactsChatResponseSchema)({
      reply: 'Done.',
      actions: [{ type: 'create-record' }],
      sessionId: 'sess_1',
    })
    expect(response.reply).toBe('Done.')
    expect(response.actions).toHaveLength(1)
    expect(response.sessionId).toBe('sess_1')
  })

  test('accepts an empty actions array', () => {
    const response = decodeOrThrow(agentFactsChatResponseSchema)({
      reply: 'Nothing to do.',
      actions: [],
      sessionId: 'sess_2',
    })
    expect(response.actions).toEqual([])
  })

  test('rejects a missing sessionId', () => {
    expect(() =>
      decodeOrThrow(agentFactsChatResponseSchema)({ reply: 'Done.', actions: [] })
    ).toThrow()
  })

  test('rejects actions that is not an array', () => {
    expect(() =>
      decodeOrThrow(agentFactsChatResponseSchema)({
        reply: 'Done.',
        actions: 'none',
        sessionId: 'sess_1',
      })
    ).toThrow()
  })
})

describe('agentFactSchema', () => {
  test('parses a stored fact', () => {
    const fact = decodeOrThrow(agentFactSchema)({
      fact: 'User prefers dark mode',
      createdAt: '2026-05-16T12:00:00Z',
    })
    expect(fact.fact).toBe('User prefers dark mode')
    expect(fact.createdAt).toBe('2026-05-16T12:00:00Z')
  })

  test('rejects a missing createdAt', () => {
    expect(() => decodeOrThrow(agentFactSchema)({ fact: 'A fact' })).toThrow()
  })
})

describe('agentFactsRecallResponseSchema', () => {
  test('parses a recall response with facts', () => {
    const response = decodeOrThrow(agentFactsRecallResponseSchema)({
      facts: [
        { fact: 'User is based in Paris', createdAt: '2026-05-16T12:00:00Z' },
        { fact: 'User works in finance', createdAt: '2026-05-16T13:00:00Z' },
      ],
    })
    expect(response.facts).toHaveLength(2)
    expect(response.facts[0]?.fact).toBe('User is based in Paris')
  })

  test('accepts an empty facts array', () => {
    const response = decodeOrThrow(agentFactsRecallResponseSchema)({ facts: [] })
    expect(response.facts).toEqual([])
  })

  test('rejects a missing facts field', () => {
    expect(() => decodeOrThrow(agentFactsRecallResponseSchema)({})).toThrow()
  })
})
