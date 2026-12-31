/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  agentConversationListItemSchema,
  agentConversationsListQuerySchema,
  agentConversationsListResponseSchema,
  agentConversationMessageSchema,
  agentConversationHeaderSchema,
  agentConversationDetailResponseSchema,
} from './conversations'

const validListItem = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  title: 'Where is my Q1 invoice?',
  sessionId: 'sess_a1b2',
  userId: 'usr_camille',
  userName: 'Camille Martin',
  messageCount: 6,
  lastActivityAt: '2026-03-15T09:42:00.000Z',
  createdAt: '2026-03-15T09:30:00.000Z',
}

const validMessage = {
  id: 'msg-001',
  role: 'assistant' as const,
  content: 'Your Q1 invoice was issued on March 1st.',
  status: 'complete' as const,
  model: 'gpt-4o',
  tokenCount: 42,
  toolCalls: null,
  createdAt: '2026-03-15T09:42:00.000Z',
}

describe('agentConversationListItemSchema', () => {
  test('accepts a fully-populated conversation row', () => {
    const result = decodeOrThrow(agentConversationListItemSchema)(validListItem)
    expect(result.id).toBe('550e8400-e29b-41d4-a716-446655440000')
    expect(result.title).toBe('Where is my Q1 invoice?')
    expect(result.sessionId).toBe('sess_a1b2')
    expect(result.messageCount).toBe(6)
    expect(result.lastActivityAt).toBe('2026-03-15T09:42:00.000Z')
  })

  test('accepts a null title and null sessionId (untitled / session-less thread)', () => {
    const result = decodeOrThrow(agentConversationListItemSchema)({
      ...validListItem,
      title: null,
      sessionId: null,
    })
    expect(result.title).toBeNull()
    expect(result.sessionId).toBeNull()
  })

  test('accepts a zero-message conversation (an opened-but-empty thread)', () => {
    expect(
      decodeOrThrow(agentConversationListItemSchema)({ ...validListItem, messageCount: 0 })
        .messageCount
    ).toBe(0)
  })

  test('rejects a negative messageCount', () => {
    expect(() =>
      decodeOrThrow(agentConversationListItemSchema)({ ...validListItem, messageCount: -1 })
    ).toThrow()
  })

  test('rejects an empty id', () => {
    expect(() =>
      decodeOrThrow(agentConversationListItemSchema)({ ...validListItem, id: '' })
    ).toThrow()
  })

  test('rejects a non-ISO lastActivityAt', () => {
    expect(() =>
      decodeOrThrow(agentConversationListItemSchema)({
        ...validListItem,
        lastActivityAt: 'yesterday',
      })
    ).toThrow()
  })

  test('names the owner by id and display name, and does NOT expose email / agentId / metadata', () => {
    const result = decodeOrThrow(agentConversationListItemSchema)({
      ...validListItem,
      // Extraneous PII / bookkeeping columns are stripped by the schema shape.
      email: 'camille.martin@example.com',
      agentId: 'agent-leak',
      metadata: { internal: true },
    })
    expect(result).toMatchObject({ userId: 'usr_camille', userName: 'Camille Martin' })
    expect('email' in result).toBe(false)
    expect('agentId' in result).toBe(false)
    expect('metadata' in result).toBe(false)
  })
})

describe('agentConversationsListQuerySchema', () => {
  test('applies cursor-pagination defaults when no fields are supplied', () => {
    const result = decodeOrThrow(agentConversationsListQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.cursor).toBeUndefined()
    expect(result.from).toBeUndefined()
    expect(result.to).toBeUndefined()
  })

  test('coerces a numeric-string limit and caps it at the 200 ceiling', () => {
    expect(decodeOrThrow(agentConversationsListQuerySchema)({ limit: '120' }).limit).toBe(120)
    expect(() => decodeOrThrow(agentConversationsListQuerySchema)({ limit: 500 })).toThrow()
  })

  test('accepts an ISO from/to date window', () => {
    const result = decodeOrThrow(agentConversationsListQuerySchema)({
      from: '2026-03-01T00:00:00.000Z',
      to: '2026-03-31T23:59:59.000Z',
    })
    expect(result.from).toBe('2026-03-01T00:00:00.000Z')
    expect(result.to).toBe('2026-03-31T23:59:59.000Z')
  })

  test('rejects a non-ISO from bound', () => {
    expect(() => decodeOrThrow(agentConversationsListQuerySchema)({ from: 'march' })).toThrow()
  })
})

describe('agentConversationsListResponseSchema', () => {
  test('accepts a populated page with a non-null cursor', () => {
    const result = decodeOrThrow(agentConversationsListResponseSchema)({
      items: [validListItem],
      nextCursor: 'eyJ2YWx1ZSI6IjIwMjYiLCJpZCI6ImFiYyJ9',
    })
    expect(result.items).toHaveLength(1)
    expect(result.nextCursor).toBe('eyJ2YWx1ZSI6IjIwMjYiLCJpZCI6ImFiYyJ9')
  })

  test('accepts an empty page (agent with no conversations) with a null cursor', () => {
    const result = decodeOrThrow(agentConversationsListResponseSchema)({
      items: [],
      nextCursor: null,
    })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a page whose item fails the inner conversation schema', () => {
    const broken = { ...validListItem, messageCount: -5 }
    expect(() =>
      decodeOrThrow(agentConversationsListResponseSchema)({ items: [broken], nextCursor: null })
    ).toThrow()
  })
})

describe('agentConversationMessageSchema', () => {
  test('accepts a fully-populated assistant message', () => {
    const result = decodeOrThrow(agentConversationMessageSchema)(validMessage)
    expect(result.role).toBe('assistant')
    expect(result.status).toBe('complete')
    expect(result.model).toBe('gpt-4o')
    expect(result.tokenCount).toBe(42)
    expect(result.toolCalls).toBeNull()
  })

  test('accepts the three documented roles', () => {
    for (const role of ['user', 'assistant', 'tool'] as const) {
      expect(decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, role }).role).toBe(
        role
      )
    }
  })

  test('rejects an unknown role', () => {
    expect(() =>
      decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, role: 'system' })
    ).toThrow()
  })

  test('accepts an incomplete (interrupted stream) status', () => {
    expect(
      decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, status: 'incomplete' })
        .status
    ).toBe('incomplete')
  })

  test('accepts the neutral unknown status a read maps an unexpected stored status to', () => {
    expect(
      decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, status: 'unknown' }).status
    ).toBe('unknown')
  })

  test('rejects a raw stored status outside the three it publishes', () => {
    expect(() =>
      decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, status: 'pending' })
    ).toThrow()
  })

  test('accepts null model and null tokenCount (a user or unattributed turn)', () => {
    const result = decodeOrThrow(agentConversationMessageSchema)({
      ...validMessage,
      role: 'user',
      model: null,
      tokenCount: null,
    })
    expect(result.model).toBeNull()
    expect(result.tokenCount).toBeNull()
  })

  test('accepts a structured toolCalls payload', () => {
    const result = decodeOrThrow(agentConversationMessageSchema)({
      ...validMessage,
      role: 'tool',
      toolCalls: [{ name: 'query_invoices', args: { status: 'open' } }],
    })
    expect(Array.isArray(result.toolCalls)).toBe(true)
  })

  test('accepts an empty content string (a pure tool-call turn)', () => {
    expect(
      decodeOrThrow(agentConversationMessageSchema)({ ...validMessage, content: '' }).content
    ).toBe('')
  })

  test('does NOT expose conversationId (the path segment is not echoed back)', () => {
    const result = decodeOrThrow(agentConversationMessageSchema)({
      ...validMessage,
      conversationId: 'conv-leak',
    })
    expect('conversationId' in result).toBe(false)
  })
})

describe('agentConversationHeaderSchema', () => {
  test('accepts a populated header', () => {
    const result = decodeOrThrow(agentConversationHeaderSchema)({
      id: validListItem.id,
      title: validListItem.title,
      sessionId: validListItem.sessionId,
      userId: validListItem.userId,
      userName: validListItem.userName,
      createdAt: validListItem.createdAt,
      lastActivityAt: validListItem.lastActivityAt,
    })
    expect(result.id).toBe(validListItem.id)
    expect(result.title).toBe('Where is my Q1 invoice?')
  })

  test('accepts a null title/sessionId header', () => {
    const result = decodeOrThrow(agentConversationHeaderSchema)({
      id: validListItem.id,
      title: null,
      sessionId: null,
      userId: validListItem.userId,
      userName: validListItem.userName,
      createdAt: validListItem.createdAt,
      lastActivityAt: validListItem.lastActivityAt,
    })
    expect(result.title).toBeNull()
    expect(result.sessionId).toBeNull()
  })
})

describe('agentConversationDetailResponseSchema', () => {
  test('accepts a conversation header plus an ordered message list', () => {
    const result = decodeOrThrow(agentConversationDetailResponseSchema)({
      conversation: {
        id: validListItem.id,
        title: validListItem.title,
        sessionId: validListItem.sessionId,
        userId: validListItem.userId,
        userName: validListItem.userName,
        createdAt: validListItem.createdAt,
        lastActivityAt: validListItem.lastActivityAt,
      },
      messages: [
        {
          ...validMessage,
          id: 'm1',
          role: 'user',
          content: 'Where is my Q1 invoice?',
          model: null,
          tokenCount: null,
        },
        { ...validMessage, id: 'm2' },
      ],
    })
    expect(result.messages).toHaveLength(2)
    expect(result.messages[0]!.role).toBe('user')
    expect(result.messages[1]!.role).toBe('assistant')
  })

  test('accepts a conversation with zero messages (an opened-but-empty thread)', () => {
    const result = decodeOrThrow(agentConversationDetailResponseSchema)({
      conversation: {
        id: validListItem.id,
        title: null,
        sessionId: null,
        userId: validListItem.userId,
        userName: validListItem.userName,
        createdAt: validListItem.createdAt,
        lastActivityAt: validListItem.lastActivityAt,
      },
      messages: [],
    })
    expect(result.messages).toEqual([])
  })

  test('rejects a detail whose message fails the inner schema', () => {
    expect(() =>
      decodeOrThrow(agentConversationDetailResponseSchema)({
        conversation: {
          id: validListItem.id,
          title: null,
          sessionId: null,
          userId: validListItem.userId,
          userName: validListItem.userName,
          createdAt: validListItem.createdAt,
          lastActivityAt: validListItem.lastActivityAt,
        },
        messages: [{ ...validMessage, role: 'system' }],
      })
    ).toThrow()
  })
})

describe('agentConversationsListQuerySchema — ?userId', () => {
  test('accepts an account id to narrow by, and refuses an empty one', () => {
    expect(decodeOrThrow(agentConversationsListQuerySchema)({ userId: 'usr_camille' }).userId).toBe(
      'usr_camille'
    )
    expect(() => decodeOrThrow(agentConversationsListQuerySchema)({ userId: '' })).toThrow()
  })
})

describe('agentConversationHeaderSchema — the person', () => {
  test('requires the person who held the conversation, by display name', () => {
    expect(() =>
      decodeOrThrow(agentConversationHeaderSchema)({
        id: validListItem.id,
        title: null,
        sessionId: null,
        createdAt: validListItem.createdAt,
        lastActivityAt: validListItem.lastActivityAt,
      })
    ).toThrow()
  })
})

describe('agentConversationsListQuerySchema — ?period and ?format', () => {
  test('accepts the three relative windows and refuses any other', () => {
    for (const period of ['7d', '30d', '90d'] as const) {
      expect(decodeOrThrow(agentConversationsListQuerySchema)({ period }).period).toBe(period)
    }
    expect(() => decodeOrThrow(agentConversationsListQuerySchema)({ period: '1y' })).toThrow()
  })

  test('accepts csv as the only alternative format', () => {
    expect(decodeOrThrow(agentConversationsListQuerySchema)({ format: 'csv' }).format).toBe('csv')
    expect(() => decodeOrThrow(agentConversationsListQuerySchema)({ format: 'xlsx' })).toThrow()
  })
})
