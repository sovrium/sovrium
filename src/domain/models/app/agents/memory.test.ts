/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentMemorySchema } from './memory'

describe('AgentMemorySchema', () => {
  test('should accept all memory types with full config', () => {
    const input = {
      knowledge: {
        enabled: true,
        sources: ['product-docs', 'faq-database'],
      },
      facts: {
        enabled: true,
        maxFacts: 500,
        namespace: 'support-agent',
      },
    }
    const result = Schema.decodeSync(AgentMemorySchema)(input)
    expect(result.knowledge?.sources).toHaveLength(2)
    expect(result.facts?.maxFacts).toBe(500)
  })

  test('should accept single memory type (facts only)', () => {
    const input = {
      facts: {
        enabled: true,
        maxFacts: 10,
      },
    }
    const result = Schema.decodeSync(AgentMemorySchema)(input)
    expect(result.facts?.enabled).toBe(true)
    expect(result.knowledge).toBeUndefined()
  })

  test('should accept empty struct (all optional)', () => {
    const input = {}
    const result = Schema.decodeSync(AgentMemorySchema)(input)
    expect(result.knowledge).toBeUndefined()
    expect(result.facts).toBeUndefined()
  })

  test('knowledge takes no retrieval tuning: AI_RAG_MAX_RESULTS and AI_RAG_SIMILARITY decide', () => {
    const knowledge = Schema.decodeSync(AgentMemorySchema)({
      knowledge: { enabled: true, sources: ['product-docs'] },
    }).knowledge
    expect(knowledge).toEqual({ enabled: true, sources: ['product-docs'] })
    expect(() =>
      Schema.decodeUnknownSync(AgentMemorySchema)(
        { knowledge: { enabled: true, retrievalLimit: 5 } },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(AgentMemorySchema)(
        { knowledge: { enabled: true, similarityThreshold: 0.7 } },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })

  test('should reject maxFacts = 0', () => {
    const input = {
      facts: { maxFacts: 0 },
    }
    expect(() => Schema.decodeSync(AgentMemorySchema)(input)).toThrow()
  })

  test('should reject invalid namespace pattern', () => {
    const input = {
      facts: { namespace: 'INVALID' },
    }
    expect(() => Schema.decodeSync(AgentMemorySchema)(input)).toThrow()
  })
})
