/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  agentAdminDetailSchema,
  agentAdminItemSchema,
  agentsListResponseSchema,
  agentsListQuerySchema,
} from './list'

describe('agentAdminItemSchema', () => {
  test('accepts a declared agent and the built-in System Agent', () => {
    expect(
      decodeSafe(agentAdminItemSchema)({
        name: 'support-assistant',
        label: 'Support assistant',
        isSystem: false,
      }).success
    ).toBe(true)
    expect(
      decodeSafe(agentAdminItemSchema)({ name: 'system', label: 'System', isSystem: true }).success
    ).toBe(true)
  })

  test('rejects an empty name — the name is the URL segment, so it can never be blank', () => {
    expect(
      decodeSafe(agentAdminItemSchema)({ name: '', label: 'Blank', isSystem: false }).success
    ).toBe(false)
  })

  test('requires a label — the sidebar and the breadcrumb print it, never the name', () => {
    expect(
      decodeSafe(agentAdminItemSchema)({ name: 'support-assistant', isSystem: false }).success
    ).toBe(false)
  })

  test('requires isSystem — the sidebar must be able to tell the System Agent apart', () => {
    expect(
      decodeSafe(agentAdminItemSchema)({ name: 'support-assistant', label: 'Support assistant' })
        .success
    ).toBe(false)
  })
})

describe('agentsListResponseSchema', () => {
  test('accepts the canonical envelope: items plus a nullable cursor', () => {
    const parsed = decodeSafe(agentsListResponseSchema)({
      items: [
        { name: 'system', label: 'System', isSystem: true },
        { name: 'support-assistant', label: 'Support assistant', isSystem: false },
      ],
      nextCursor: null,
    })
    expect(parsed.success).toBe(true)
  })

  test('accepts an opaque cursor string for a further page', () => {
    expect(
      decodeSafe(agentsListResponseSchema)({
        items: [{ name: 'system', label: 'System', isSystem: true }],
        nextCursor: 'ZGVmYXVsdA==',
      }).success
    ).toBe(true)
  })

  test('rejects a response missing nextCursor — the sidebar reader expects the buckets envelope verbatim', () => {
    expect(
      decodeSafe(agentsListResponseSchema)({
        items: [{ name: 'system', label: 'System', isSystem: true }],
      }).success
    ).toBe(false)
  })

  test('rejects a malformed item rather than passing it through to the sidebar', () => {
    expect(
      decodeSafe(agentsListResponseSchema)({ items: [{ name: 'system' }], nextCursor: null })
        .success
    ).toBe(false)
  })
})

describe('agentsListQuerySchema', () => {
  test('accepts the first page with no parameter', () => {
    expect(decodeOrThrow(agentsListQuerySchema)({})).toEqual({})
  })

  test('accepts a limit the route clamps rather than refuses', () => {
    // The handler answers `limit=500` and `limit=abc` with a page of 50, not a
    // 400 — so the contract must not refuse them either.
    for (const limit of ['50', '500', 'abc']) {
      expect(decodeOrThrow(agentsListQuerySchema)({ limit })).toEqual({ limit })
    }
  })

  test('accepts an opaque cursor, which a stale value rewinds rather than errors', () => {
    expect(
      decodeOrThrow(agentsListQuerySchema)({ cursor: 'eyJhZnRlck5hbWUiOiJzeXN0ZW0ifQ==' })
    ).toEqual({
      cursor: 'eyJhZnRlck5hbWUiOiJzeXN0ZW0ifQ==',
    })
  })

  test('rejects a non-string limit', () => {
    expect(decodeSafe(agentsListQuerySchema)({ limit: 50 }).success).toBe(false)
  })
})

describe('agentAdminDetailSchema', () => {
  const detail = {
    name: 'quote-assistant',
    label: 'Quote assistant',
    isSystem: false,
    model: 'mistral-small',
    tools: ['record.read', 'record.list'],
    conversationCount: 214,
  }

  test('accepts an agent with its model, its tools and its conversation count', () => {
    expect(decodeOrThrow(agentAdminDetailSchema)(detail)).toEqual(detail)
  })

  test('accepts an agent with no model named anywhere and no tool', () => {
    expect(decodeSafe(agentAdminDetailSchema)({ ...detail, model: null, tools: [] }).success).toBe(
      true
    )
  })

  test('carries the tools as a person reads them, in the same order, and leaves them optional', () => {
    const labelled = { ...detail, toolLabels: ['Record read', 'Record list'] }
    expect(decodeOrThrow(agentAdminDetailSchema)(labelled).toolLabels).toEqual([
      'Record read',
      'Record list',
    ])
    expect(decodeOrThrow(agentAdminDetailSchema)(detail).toolLabels).toBeUndefined()
  })

  test('refuses a negative conversation count', () => {
    expect(decodeSafe(agentAdminDetailSchema)({ ...detail, conversationCount: -1 }).success).toBe(
      false
    )
  })
})

describe('agentAdminItemSchema description', () => {
  test('carries what a declared agent says it is for, and leaves it optional', () => {
    const item = { name: 'support-assistant', label: 'Support assistant', isSystem: false }
    expect(
      decodeOrThrow(agentAdminItemSchema)({ ...item, description: 'Answers customers.' })
        .description
    ).toBe('Answers customers.')
    expect(decodeOrThrow(agentAdminItemSchema)(item).description).toBeUndefined()
  })
})
