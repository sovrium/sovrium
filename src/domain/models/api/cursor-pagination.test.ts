/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { cursorPaginationQuerySchema, cursorPaginationResponseSchema } from './cursor-pagination'

describe('cursorPaginationQuerySchema', () => {
  test('applies default limit of 50 when omitted', () => {
    const result = decodeOrThrow(cursorPaginationQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.cursor).toBeUndefined()
  })

  test('coerces a numeric-string limit to a number', () => {
    const result = decodeOrThrow(cursorPaginationQuerySchema)({ limit: '120' })
    expect(result.limit).toBe(120)
  })

  test('accepts a base64-shaped opaque cursor', () => {
    const cursor = 'eyJ0Ijo3MTYzMDAwLCJpZCI6ImF1ZGl0XzAxSEsifQ=='
    const result = decodeOrThrow(cursorPaginationQuerySchema)({ cursor, limit: 25 })
    expect(result.cursor).toBe(cursor)
    expect(result.limit).toBe(25)
  })

  test('rejects a limit above the 200 ceiling', () => {
    expect(() => decodeOrThrow(cursorPaginationQuerySchema)({ limit: 201 })).toThrow()
  })

  test('rejects a non-positive limit', () => {
    expect(() => decodeOrThrow(cursorPaginationQuerySchema)({ limit: 0 })).toThrow()
  })
})

describe('cursorPaginationResponseSchema', () => {
  const itemSchema = Schema.Struct({ id: Schema.String, value: Schema.Finite })
  const responseSchema = cursorPaginationResponseSchema(itemSchema)

  test('accepts a populated page with a non-null next cursor', () => {
    const input = {
      items: [
        { id: 'a', value: 1 },
        { id: 'b', value: 2 },
      ],
      nextCursor: 'eyJpZCI6ImIifQ==',
    }
    const result = decodeOrThrow(responseSchema)(input)
    expect(result.items).toHaveLength(2)
    expect(result.nextCursor).toBe('eyJpZCI6ImIifQ==')
  })

  test('accepts an empty page with a null cursor (end of stream)', () => {
    const result = decodeOrThrow(responseSchema)({ items: [], nextCursor: null })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a response missing nextCursor', () => {
    expect(() => decodeOrThrow(responseSchema)({ items: [] })).toThrow()
  })

  test('rejects items that fail the inner item schema', () => {
    expect(() =>
      decodeOrThrow(responseSchema)({
        items: [{ id: 'a', value: 'not-a-number' }],
        nextCursor: null,
      })
    ).toThrow()
  })
})
