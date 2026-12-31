/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  chunkText,
  resolveChunkSettings,
} from './rag-chunking'

describe('chunkText', () => {
  test('returns no chunks for empty or whitespace-only text', () => {
    expect(chunkText('')).toEqual([])
    expect(chunkText('   \n  ')).toEqual([])
  })

  test('returns a single chunk when text is shorter than the chunk size', () => {
    const chunks = chunkText('short text', { chunkSize: 100, chunkOverlap: 10 })
    expect(chunks).toEqual(['short text'])
  })

  test('splits long text into multiple overlapping chunks', () => {
    const text = 'A'.repeat(1000)
    const chunks = chunkText(text, { chunkSize: 200, chunkOverlap: 20 })
    expect(chunks.length).toBeGreaterThanOrEqual(4)
    // every chunk is at most chunkSize characters
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(200))
  })

  test('clamps overlap >= size so the window always advances', () => {
    const text = 'B'.repeat(50)
    const chunks = chunkText(text, { chunkSize: 10, chunkOverlap: 20 })
    // must terminate (no infinite loop) and cover the text
    expect(chunks.length).toBeGreaterThan(0)
  })

  test('trims the source text before chunking', () => {
    const chunks = chunkText('  hello  ', { chunkSize: 100, chunkOverlap: 0 })
    expect(chunks).toEqual(['hello'])
  })
})

describe('resolveChunkSettings', () => {
  test('falls back to defaults when env vars are unset', () => {
    expect(resolveChunkSettings({})).toEqual({
      chunkSize: DEFAULT_CHUNK_SIZE,
      chunkOverlap: DEFAULT_CHUNK_OVERLAP,
    })
  })

  test('reads valid positive integers from env', () => {
    expect(resolveChunkSettings({ AI_RAG_CHUNK_SIZE: '256', AI_RAG_CHUNK_OVERLAP: '30' })).toEqual({
      chunkSize: 256,
      chunkOverlap: 30,
    })
  })

  test('ignores invalid env values and uses defaults', () => {
    expect(resolveChunkSettings({ AI_RAG_CHUNK_SIZE: 'abc', AI_RAG_CHUNK_OVERLAP: '-5' })).toEqual({
      chunkSize: DEFAULT_CHUNK_SIZE,
      chunkOverlap: DEFAULT_CHUNK_OVERLAP,
    })
  })
})
