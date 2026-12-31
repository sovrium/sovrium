/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  listEventsQuerySchema,
  analyticsEventResponseSchema,
  listEventsResponseSchema,
} from './analytics-events'

describe('listEventsQuerySchema', () => {
  test('accepts valid query with defaults', () => {
    const result = decodeOrThrow(listEventsQuerySchema)({})
    expect(result.limit).toBe(50)
  })

  test('accepts event_type filter', () => {
    const result = decodeOrThrow(listEventsQuerySchema)({ event_type: 'track' })
    expect(result.event_type).toBe('track')
  })

  test('rejects limit above 1000', () => {
    expect(() => decodeOrThrow(listEventsQuerySchema)({ limit: 2000 })).toThrow()
  })
})

describe('analyticsEventResponseSchema', () => {
  test('validates a complete event', () => {
    const event = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      app_name: 'test-app',
      event_type: 'track',
      event_name: 'signup',
      visitor_hash: 'abc123',
      session_hash: 'def456',
      org_id: null,
      timestamp: '2025-01-15T10:30:00Z',
      properties: { plan: 'pro' },
    }
    const result = decodeOrThrow(analyticsEventResponseSchema)(event)
    expect(result.event_type).toBe('track')
  })

  test('accepts an event whose identifiers are withheld as null', () => {
    const result = decodeOrThrow(analyticsEventResponseSchema)({
      id: '550e8400-e29b-41d4-a716-446655440000',
      app_name: 'test-app',
      event_type: 'track',
      event_name: 'signup',
      visitor_hash: null,
      session_hash: null,
      org_id: null,
      timestamp: '2025-01-15T10:30:00Z',
      properties: {},
    })
    expect(result.visitor_hash).toBeNull()
    expect(result.session_hash).toBeNull()
  })

  test('is the snake_case shape the events endpoint answers, not a camelCase one', () => {
    // The handler answers snake_case keys: a camelCase event is not this
    // contract.
    expect(() =>
      decodeOrThrow(analyticsEventResponseSchema)({
        id: '550e8400-e29b-41d4-a716-446655440000',
        appName: 'test-app',
        eventType: 'track',
        eventName: 'signup',
        orgId: null,
        visitorHash: 'abc123',
        sessionHash: 'def456',
        timestamp: '2025-01-15T10:30:00Z',
        properties: {},
      })
    ).toThrow()
  })
})

describe('listEventsResponseSchema', () => {
  test('validates paginated response', () => {
    const response = {
      events: [],
      pagination: {
        total: 0,
        limit: 50,
        offset: 0,
        hasMore: false,
      },
    }
    const result = decodeOrThrow(listEventsResponseSchema)(response)
    expect(result.pagination.total).toBe(0)
  })
})
