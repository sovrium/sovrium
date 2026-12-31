/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chunkFieldsOf,
  cosineSimilarity,
  deserializeEmbedding,
  serializeEmbedding,
} from './ai-embedding-vector-math'

describe('serializeEmbedding / deserializeEmbedding', () => {
  test('round-trips a vector through the BLOB encoding (float32 precision)', () => {
    const original = [0.95, 0.31, 0.0]
    const blob = serializeEmbedding(original)
    const decoded = deserializeEmbedding(blob)
    expect(decoded).toHaveLength(3)
    for (let i = 0; i < original.length; i++) {
      expect(decoded[i]!).toBeCloseTo(original[i]!, 5)
    }
  })

  test('serializeEmbedding produces a 4-byte-per-element buffer', () => {
    expect(serializeEmbedding([1, 2, 3]).byteLength).toBe(12)
  })

  test('decodes a Buffer-backed BLOB (bun:sqlite surfaces Buffer)', () => {
    const blob = serializeEmbedding([0.6, 0.8])
    const asBuffer = Buffer.from(blob.buffer, blob.byteOffset, blob.byteLength)
    const decoded = deserializeEmbedding(asBuffer)
    expect(decoded[0]!).toBeCloseTo(0.6, 5)
    expect(decoded[1]!).toBeCloseTo(0.8, 5)
  })

  test('decodes a non-zero byteOffset view correctly', () => {
    const blob = serializeEmbedding([0.1, 0.99])
    // Embed the bytes in a larger buffer at an offset to exercise the slice copy.
    const padded = new Uint8Array(blob.byteLength + 8)
    padded.set(blob, 8)
    const view = padded.subarray(8)
    const decoded = deserializeEmbedding(view)
    expect(decoded[0]!).toBeCloseTo(0.1, 5)
    expect(decoded[1]!).toBeCloseTo(0.99, 5)
  })

  test('decodes an unknown/null BLOB to an empty vector', () => {
    expect(deserializeEmbedding(null)).toEqual([])
    expect(deserializeEmbedding(undefined)).toEqual([])
    expect(deserializeEmbedding('not-a-blob')).toEqual([])
  })
})

describe('cosineSimilarity', () => {
  const query = [1.0, 0.0, 0.0]
  const alpha = [0.95, 0.31, 0.0]
  const beta = [0.6, 0.8, 0.0]
  const gamma = [0.1, 0.99, 0.0]

  test('identical vectors score 1', () => {
    expect(cosineSimilarity(query, query)).toBeCloseTo(1, 6)
  })

  test('orthogonal vectors score 0', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6)
  })

  test('produces the strict alpha > beta > gamma ranking from the RAG corpus', () => {
    const simAlpha = cosineSimilarity(query, alpha)
    const simBeta = cosineSimilarity(query, beta)
    const simGamma = cosineSimilarity(query, gamma)
    expect(simAlpha).toBeGreaterThan(simBeta)
    expect(simBeta).toBeGreaterThan(simGamma)
    // All within the normalized [0, 1] band.
    expect(simAlpha).toBeLessThanOrEqual(1)
    expect(simGamma).toBeGreaterThanOrEqual(0)
  })

  test('gamma falls below a 0.5 similarity floor; alpha and beta survive', () => {
    expect(cosineSimilarity(query, gamma)).toBeLessThan(0.5)
    expect(cosineSimilarity(query, alpha)).toBeGreaterThanOrEqual(0.5)
    expect(cosineSimilarity(query, beta)).toBeGreaterThanOrEqual(0.5)
  })

  test('returns 0 for empty or mismatched-length vectors', () => {
    expect(cosineSimilarity([], [])).toBe(0)
    expect(cosineSimilarity([1, 2], [1])).toBe(0)
  })

  test('returns 0 when either vector has zero magnitude', () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0)
  })
})

describe('chunkFieldsOf', () => {
  test('reads the field names from a parsed metadata object', () => {
    expect(chunkFieldsOf({ table: 't', recordId: '1', fields: ['title'] })).toEqual(['title'])
  })

  test('reads the field names from a JSON string', () => {
    expect(chunkFieldsOf('{"fields":["title","notes"]}')).toEqual(['title', 'notes'])
  })

  test('is undefined when the chunk records no fields', () => {
    expect(chunkFieldsOf({ table: 't', recordId: '1' })).toBeUndefined()
    expect(chunkFieldsOf(null)).toBeUndefined()
    expect(chunkFieldsOf(undefined)).toBeUndefined()
    expect(chunkFieldsOf('not json')).toBeUndefined()
  })

  test('is undefined when the recorded fields are not all names', () => {
    expect(chunkFieldsOf({ fields: ['title', 3] })).toBeUndefined()
    expect(chunkFieldsOf({ fields: 'title' })).toBeUndefined()
  })
})
