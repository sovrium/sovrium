/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  paginationSchema,
  paginationQuerySchema,
  timestampSchema,
  successResponseSchema,
} from './common'

describe('paginationSchema', () => {
  test('validates complete pagination object', () => {
    const input = {
      page: 1,
      limit: 20,
      offset: 0,
      total: 100,
      totalPages: 5,
      hasNextPage: true,
      hasPreviousPage: false,
    }
    const result = decodeOrThrow(paginationSchema)(input)
    expect(result).toEqual(input)
  })

  test('rejects non-integer page', () => {
    const input = {
      page: 1.5,
      limit: 20,
      offset: 0,
      total: 100,
      totalPages: 5,
      hasNextPage: true,
      hasPreviousPage: false,
    }
    expect(() => decodeOrThrow(paginationSchema)(input)).toThrow()
  })

  test('rejects page less than 1', () => {
    const input = {
      page: 0,
      limit: 20,
      offset: 0,
      total: 100,
      totalPages: 5,
      hasNextPage: true,
      hasPreviousPage: false,
    }
    expect(() => decodeOrThrow(paginationSchema)(input)).toThrow()
  })

  test('rejects negative offset', () => {
    const input = {
      page: 1,
      limit: 20,
      offset: -1,
      total: 100,
      totalPages: 5,
      hasNextPage: true,
      hasPreviousPage: false,
    }
    expect(() => decodeOrThrow(paginationSchema)(input)).toThrow()
  })

  test('rejects missing fields', () => {
    expect(() => decodeOrThrow(paginationSchema)({ page: 1 })).toThrow()
  })
})

describe('paginationQuerySchema', () => {
  test('applies defaults when no values provided', () => {
    const result = decodeOrThrow(paginationQuerySchema)({})
    expect(result).toEqual({ page: 1, limit: 20 })
  })

  test('coerces string values to numbers', () => {
    const result = decodeOrThrow(paginationQuerySchema)({ page: '3', limit: '50' })
    expect(result).toEqual({ page: 3, limit: 50 })
  })

  test('rejects limit over 100', () => {
    expect(() => decodeOrThrow(paginationQuerySchema)({ limit: 101 })).toThrow()
  })

  test('rejects page less than 1', () => {
    expect(() => decodeOrThrow(paginationQuerySchema)({ page: 0 })).toThrow()
  })

  test('rejects limit less than 1', () => {
    expect(() => decodeOrThrow(paginationQuerySchema)({ limit: 0 })).toThrow()
  })
})

describe('timestampSchema', () => {
  test('validates ISO 8601 timestamps', () => {
    const input = {
      createdAt: '2025-01-15T10:30:00Z',
      updatedAt: '2025-01-15T11:00:00Z',
    }
    const result = decodeOrThrow(timestampSchema)(input)
    expect(result).toEqual(input)
  })

  test('rejects non-ISO strings', () => {
    expect(() =>
      decodeOrThrow(timestampSchema)({
        createdAt: 'not-a-date',
        updatedAt: '2025-01-15T10:30:00Z',
      })
    ).toThrow()
  })

  test('rejects missing timestamps', () => {
    expect(() => decodeOrThrow(timestampSchema)({ createdAt: '2025-01-15T10:30:00Z' })).toThrow()
  })
})

describe('successResponseSchema', () => {
  test('validates success response', () => {
    const result = decodeOrThrow(successResponseSchema)({ success: true })
    expect(result).toEqual({ success: true })
  })

  test('rejects false value', () => {
    expect(() => decodeOrThrow(successResponseSchema)({ success: false })).toThrow()
  })

  test('rejects missing success field', () => {
    expect(() => decodeOrThrow(successResponseSchema)({})).toThrow()
  })
})
