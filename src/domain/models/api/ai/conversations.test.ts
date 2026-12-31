/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  conversationSummarySchema,
  conversationMessageSchema,
  conversationListResponseSchema,
  conversationDetailResponseSchema,
  conversationEditRequestSchema,
  conversationMessagePartSchema,
  conversationTurnResponseSchema,
} from './conversations'

describe('conversationSummarySchema', () => {
  test('accepts valid summary', () => {
    const result = decodeOrThrow(conversationSummarySchema)({
      sessionId: 'sess-123',
      title: 'Chat about tables',
      agentName: null,
      messageCount: 5,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T01:00:00Z',
    })
    expect(result.sessionId).toBe('sess-123')
    expect(result.messageCount).toBe(5)
  })

  test('rejects negative messageCount', () => {
    expect(() =>
      decodeOrThrow(conversationSummarySchema)({
        sessionId: 's',
        title: null,
        agentName: null,
        messageCount: -1,
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
      })
    ).toThrow()
  })
})

describe('conversationMessageSchema', () => {
  test('accepts valid message', () => {
    const result = decodeOrThrow(conversationMessageSchema)({
      id: 'msg-1',
      role: 'user',
      content: 'Hello',
      actions: [],
      createdAt: '2025-01-01T00:00:00Z',
    })
    expect(result.role).toBe('user')
  })

  test('accepts message with tokenUsage', () => {
    const result = decodeOrThrow(conversationMessageSchema)({
      id: 'msg-2',
      role: 'assistant',
      content: 'Hi there',
      actions: [{ type: 'query' }],
      tokenUsage: { prompt: 10, completion: 20, total: 30 },
      createdAt: '2025-01-01T00:00:00Z',
    })
    expect(result.tokenUsage?.total).toBe(30)
  })

  test('rejects invalid role', () => {
    expect(() =>
      decodeOrThrow(conversationMessageSchema)({
        id: 'msg-1',
        role: 'unknown',
        content: 'test',
        actions: [],
        createdAt: '2025-01-01T00:00:00Z',
      })
    ).toThrow()
  })
})

describe('conversationMessagePartSchema', () => {
  const message = {
    id: 'msg-7',
    role: 'user',
    content: 'Does this price list match our 2026 rates?',
    actions: [],
    createdAt: '2026-10-13T09:00:00Z',
  }

  test('a message sent as parts returns them in order, uploads completed with name and type', () => {
    const parts = [
      { type: 'text', text: 'Does this price list match our 2026 rates?' },
      { type: 'file', attachmentId: 'att_1', name: 'price-list.csv', mimeType: 'text/csv' },
    ] as const
    expect(decodeOrThrow(conversationMessageSchema)({ ...message, parts }).parts).toEqual(parts)
  })

  test('a message sent as text alone has no parts', () => {
    expect(decodeOrThrow(conversationMessageSchema)(message).parts).toBeUndefined()
  })

  test('a part whose upload no longer exists comes back with its id alone', () => {
    expect(
      decodeOrThrow(conversationMessagePartSchema)({ type: 'image', attachmentId: 'att_9' })
    ).toEqual({ type: 'image', attachmentId: 'att_9' })
  })

  test('refuses an upload part without its id', () => {
    expect(() =>
      decodeOrThrow(conversationMessagePartSchema)({ type: 'file', name: 'price-list.csv' })
    ).toThrow()
  })
})

describe('conversationListResponseSchema', () => {
  test('accepts valid list response', () => {
    const result = decodeOrThrow(conversationListResponseSchema)({
      conversations: [],
      total: 0,
    })
    expect(result.total).toBe(0)
  })
})

describe('conversationDetailResponseSchema', () => {
  test('accepts a branch with siblings and rendered html', () => {
    const result = decodeOrThrow(conversationDetailResponseSchema)({
      sessionId: 's1',
      messages: [
        {
          id: 'q2',
          role: 'user',
          content: 'Quote for 5 days?',
          siblings: ['q1', 'q2'],
          createdAt: '2025-01-01T00:00:00Z',
        },
        {
          id: 'a2',
          role: 'assistant',
          content: '**6,000 EUR**',
          html: '<p><strong>6,000 EUR</strong></p>',
          status: 'complete',
          createdAt: '2025-01-01T00:00:01Z',
        },
      ],
    })
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0]?.siblings).toEqual(['q1', 'q2'])
  })
})

describe('conversationListResponseSchema summary', () => {
  test('accepts a summary without a message count', () => {
    const result = decodeOrThrow(conversationSummarySchema)({
      sessionId: 's',
      title: 'Quote',
      agentName: 'quote-agent',
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    })
    expect(result.messageCount).toBeUndefined()
  })
})

describe('conversationEditRequestSchema', () => {
  test('rejects empty content', () => {
    expect(() => decodeOrThrow(conversationEditRequestSchema)({ content: '' })).toThrow()
  })
})

describe('conversationTurnResponseSchema', () => {
  test('accepts an answer with its citations and branch', () => {
    const result = decodeOrThrow(conversationTurnResponseSchema)({
      sessionId: 's1',
      reply: 'Up to 50MB [1].',
      actions: [],
      citations: [{ index: 1, source: '/k/manual.md', label: 'Manual', excerpt: 'Max 50MB.' }],
      messages: [],
    })
    expect(result.citations?.[0]?.index).toBe(1)
  })
})
