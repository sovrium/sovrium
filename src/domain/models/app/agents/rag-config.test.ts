/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_MAX_RESULTS,
  DEFAULT_SIMILARITY,
  resolveRagConfig,
} from './rag-config'

describe('resolveRagConfig', () => {
  test('falls back to defaults when env vars are unset', () => {
    const config = resolveRagConfig({}, 'fallback-model')
    expect(config.similarity).toBe(DEFAULT_SIMILARITY)
    expect(config.maxResults).toBe(DEFAULT_MAX_RESULTS)
    expect(config.dimensions).toBe(DEFAULT_DIMENSIONS)
    expect(config.embeddingModel).toBe('fallback-model')
  })

  test('reads valid RAG env vars', () => {
    const config = resolveRagConfig(
      {
        AI_RAG_SIMILARITY: '0.7',
        AI_RAG_MAX_RESULTS: '3',
        AI_RAG_CHUNK_SIZE: '256',
        AI_RAG_CHUNK_OVERLAP: '30',
        AI_EMBEDDING_MODEL: 'text-embedding-3-small',
        AI_EMBEDDING_DIMENSIONS: '768',
      },
      'fallback-model'
    )
    expect(config.similarity).toBe(0.7)
    expect(config.maxResults).toBe(3)
    expect(config.chunkSize).toBe(256)
    expect(config.chunkOverlap).toBe(30)
    expect(config.embeddingModel).toBe('text-embedding-3-small')
    expect(config.dimensions).toBe(768)
  })

  test('uses the provider fallback model when AI_EMBEDDING_MODEL is unset', () => {
    const config = resolveRagConfig({}, 'provider-default')
    expect(config.embeddingModel).toBe('provider-default')
  })

  test('rejects an out-of-range similarity and falls back to the default', () => {
    expect(resolveRagConfig({ AI_RAG_SIMILARITY: '1.5' }, 'm').similarity).toBe(DEFAULT_SIMILARITY)
    expect(resolveRagConfig({ AI_RAG_SIMILARITY: '-0.1' }, 'm').similarity).toBe(DEFAULT_SIMILARITY)
  })

  test('rejects a non-positive maxResults and falls back to the default', () => {
    expect(resolveRagConfig({ AI_RAG_MAX_RESULTS: '0' }, 'm').maxResults).toBe(DEFAULT_MAX_RESULTS)
  })
})
