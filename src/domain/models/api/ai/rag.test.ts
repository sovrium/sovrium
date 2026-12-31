/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  agentKnowledgeConfigResponseSchema,
  ragConfigResponseSchema,
  ragRebuildRequestSchema,
  ragRebuildResponseSchema,
  ragRebuildStatsSchema,
  ragStatusResponseSchema,
} from './rag'

describe('ragRebuildRequestSchema', () => {
  test('accepts empty request (rebuild all)', () => {
    const result = decodeOrThrow(ragRebuildRequestSchema)({})
    expect(result.agent).toBeUndefined()
  })

  test('accepts request with agent filter', () => {
    const result = decodeOrThrow(ragRebuildRequestSchema)({ agent: 'support-bot' })
    expect(result.agent).toBe('support-bot')
  })
})

describe('ragRebuildStatsSchema', () => {
  test('accepts valid stats', () => {
    const result = decodeOrThrow(ragRebuildStatsSchema)({
      tables: { users: 10, posts: 25 },
      documents: { 'readme.md': 3 },
      totalChunks: 38,
      duration: 1500.5,
    })
    expect(result.totalChunks).toBe(38)
  })

  test('rejects negative totalChunks', () => {
    expect(() =>
      decodeOrThrow(ragRebuildStatsSchema)({
        tables: {},
        documents: {},
        totalChunks: -1,
        duration: 100,
      })
    ).toThrow()
  })

  test('rejects negative duration', () => {
    expect(() =>
      decodeOrThrow(ragRebuildStatsSchema)({
        tables: {},
        documents: {},
        totalChunks: 0,
        duration: -1,
      })
    ).toThrow()
  })
})

describe('ragRebuildResponseSchema', () => {
  test('accepts completed response', () => {
    const result = decodeOrThrow(ragRebuildResponseSchema)({
      status: 'completed',
      stats: { tables: {}, documents: {}, totalChunks: 0, duration: 100 },
    })
    expect(result.status).toBe('completed')
  })

  test('accepts failed response with agent', () => {
    const result = decodeOrThrow(ragRebuildResponseSchema)({
      status: 'failed',
      agent: 'support-bot',
      stats: { tables: {}, documents: {}, totalChunks: 0, duration: 50 },
    })
    expect(result.status).toBe('failed')
    expect(result.agent).toBe('support-bot')
  })

  test('rejects invalid status', () => {
    expect(() =>
      decodeOrThrow(ragRebuildResponseSchema)({
        status: 'running',
        stats: { tables: {}, documents: {}, totalChunks: 0, duration: 0 },
      })
    ).toThrow()
  })
})

describe('ragConfigResponseSchema', () => {
  test('keeps the resolved configuration, keys in its order', () => {
    const body = {
      similarity: 0.5,
      maxResults: 5,
      chunkSize: 1000,
      chunkOverlap: 200,
      embeddingModel: 'text-embedding-3-small',
      dimensions: 1536,
    }
    const decoded = decodeOrThrow(ragConfigResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded)).toEqual(Object.keys(body))
  })
})

describe('ragStatusResponseSchema', () => {
  test('lists the knowledge documents', () => {
    const body = { documents: [{ path: 'handbook.md' }, { path: 'pricing/refunds.pdf' }] }
    expect(decodeOrThrow(ragStatusResponseSchema)(body)).toEqual(body)
  })
})

describe('agentKnowledgeConfigResponseSchema', () => {
  test('keeps every key of a declared table and document', () => {
    const body = {
      name: 'support-bot',
      knowledge: {
        tables: [{ table: 'faq', fields: ['question', 'answer'], filter: { published: true } }],
        documents: [{ path: 'handbook.md', label: 'Handbook' }],
      },
    }
    const decoded = decodeOrThrow(agentKnowledgeConfigResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded)).toEqual(['name', 'knowledge'])
  })

  test('accepts an agent with no knowledge declared', () => {
    const body = { name: 'support-bot', knowledge: { tables: [], documents: [] } }
    expect(decodeOrThrow(agentKnowledgeConfigResponseSchema)(body)).toEqual(body)
  })
})
