/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PaginationTypeLiteral, paginationFields } from './pagination'

describe('PaginationTypeLiteral', () => {
  test('decodes the literal value "pagination"', () => {
    const result = Schema.decodeSync(PaginationTypeLiteral)('pagination')
    expect(result).toBe('pagination')
  })

  test('rejects invalid values', () => {
    expect(() => Schema.decodeUnknownSync(PaginationTypeLiteral)('other')).toThrow()
  })
})

describe('paginationFields', () => {
  test('decodes totalPages, currentPage, siblingCount and refuses an invalid currentPage', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(paginationFields))
    expect(decode({ totalPages: 12, currentPage: 3, siblingCount: 1 })).toEqual({
      totalPages: 12,
      currentPage: 3,
      siblingCount: 1,
    })
    expect(() => decode({ currentPage: '3' })).toThrow('at ["currentPage"]')
  })
})

describe('pagination variant and labels', () => {
  test('decodes the simple variant with authored labels, and refuses an unknown variant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(paginationFields))
    const pager = {
      paginationVariant: 'simple',
      previousLabel: 'Newer articles',
      nextLabel: 'Older articles',
    } as const
    expect(decode(pager)).toEqual(pager)
    expect(() => decode({ paginationVariant: 'dots' })).toThrow()
  })
})
