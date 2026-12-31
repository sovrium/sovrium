/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { searchRequestSchema, searchResponseSchema, searchResultItemSchema } from './search'

describe('searchRequestSchema', () => {
  test('should accept valid search request', () => {
    const result = decodeOrThrow(searchRequestSchema)({
      query: 'widget',
      table: 'products',
      fields: ['name', 'description'],
      engine: 'fts',
      limit: 20,
      offset: 0,
      highlight: true,
    })
    expect(result.query).toBe('widget')
    expect(result.engine).toBe('fts')
  })

  test('should accept minimal request (query + table)', () => {
    const result = decodeOrThrow(searchRequestSchema)({ query: 'test', table: 'items' })
    expect(result.query).toBe('test')
    expect(result.table).toBe('items')
  })

  test('should reject empty query', () => {
    expect(() => decodeOrThrow(searchRequestSchema)({ query: '', table: 'items' })).toThrow()
  })

  test('should reject invalid engine', () => {
    expect(() =>
      decodeOrThrow(searchRequestSchema)({ query: 'test', table: 'items', engine: 'elasticsearch' })
    ).toThrow()
  })

  test('should reject limit over 200', () => {
    expect(() =>
      decodeOrThrow(searchRequestSchema)({ query: 'test', table: 'items', limit: 201 })
    ).toThrow()
  })
})

describe('searchResultItemSchema', () => {
  test('should accept full result item', () => {
    const result = decodeOrThrow(searchResultItemSchema)({
      id: '123',
      score: 0.95,
      highlights: { name: '<mark>widget</mark> pro' },
      record: { name: 'Widget Pro', price: 29.99 },
    })
    expect(result.id).toBe('123')
    expect(result.score).toBe(0.95)
  })

  test('should accept minimal result item', () => {
    const result = decodeOrThrow(searchResultItemSchema)({
      id: '123',
      record: { name: 'Widget' },
    })
    expect(result.id).toBe('123')
    expect(result.score).toBeUndefined()
  })
})

describe('searchResponseSchema', () => {
  test('should accept valid response', () => {
    const result = decodeOrThrow(searchResponseSchema)({
      results: [{ id: '1', record: { name: 'Widget' } }],
      total: 1,
      query: 'widget',
      engine: 'fts',
    })
    expect(result.total).toBe(1)
    expect(result.engine).toBe('fts')
  })

  test('should accept empty results', () => {
    const result = decodeOrThrow(searchResponseSchema)({
      results: [],
      total: 0,
      query: 'nonexistent',
      engine: 'client',
    })
    expect(result.results).toHaveLength(0)
  })
})
