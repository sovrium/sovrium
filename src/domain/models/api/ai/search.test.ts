/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { ragSearchRequestSchema, ragSearchResultSchema, ragSearchResponseSchema } from './search'

const scored = (similarity: number) =>
  decodeOrThrow(ragSearchResultSchema)({
    agentName: 'a',
    sourceRef: 's',
    content: 'c',
    similarity,
  }).similarity

describe('ragSearchRequestSchema', () => {
  test('accepts a minimal query without an agent filter', () => {
    const result = decodeOrThrow(ragSearchRequestSchema)({ query: 'how do refunds work?' })
    expect(result.query).toBe('how do refunds work?')
    expect(result.agent).toBeUndefined()
  })

  test('accepts a query scoped to a named agent', () => {
    const result = decodeOrThrow(ragSearchRequestSchema)({
      query: 'shipping policy',
      agent: 'support-bot',
    })
    expect(result.agent).toBe('support-bot')
  })

  test('rejects an empty query', () => {
    expect(() => decodeOrThrow(ragSearchRequestSchema)({ query: '' })).toThrow()
  })

  test('rejects a missing query', () => {
    expect(() => decodeOrThrow(ragSearchRequestSchema)({})).toThrow()
  })
})

describe('ragSearchResultSchema', () => {
  test('accepts a populated result row', () => {
    const result = decodeOrThrow(ragSearchResultSchema)({
      agentName: 'support-bot',
      sourceRef: 'docs/refunds.md#chunk-3',
      content: 'Refunds are processed within 5 business days.',
      similarity: 0.87,
    })
    expect(result.agentName).toBe('support-bot')
    expect(result.similarity).toBe(0.87)
  })

  test('keeps global knowledge, which has no agent and may have no source', () => {
    const body = { agentName: null, sourceRef: null, content: 'c', similarity: 0.7 }
    expect(decodeOrThrow(ragSearchResultSchema)(body)).toEqual(body)
  })

  test('keeps a similarity past either end of the 0..1 range', () => {
    expect(scored(1.000_000_1)).toBe(1.000_000_1)
    expect(scored(-0.25)).toBe(-0.25)
  })

  test('rejects a similarity that is not a finite number', () => {
    expect(() =>
      decodeOrThrow(ragSearchResultSchema)({
        agentName: 'a',
        sourceRef: 's',
        content: 'c',
        similarity: Number.NaN,
      })
    ).toThrow()
  })
})

describe('ragSearchResponseSchema', () => {
  test('accepts an empty results array (graceful degradation case)', () => {
    const result = decodeOrThrow(ragSearchResponseSchema)({ results: [] })
    expect(result.results).toEqual([])
  })

  test('accepts a populated results array', () => {
    const result = decodeOrThrow(ragSearchResponseSchema)({
      results: [
        { agentName: 'a', sourceRef: 'r1', content: 'c1', similarity: 0.9 },
        { agentName: 'a', sourceRef: 'r2', content: 'c2', similarity: 0.8 },
      ],
    })
    expect(result.results).toHaveLength(2)
  })
})
