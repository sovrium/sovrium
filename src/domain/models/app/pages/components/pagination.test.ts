/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DataTablePaginationSchema, isWithinPageWindow } from './pagination'

describe('DataTablePaginationSchema', () => {
  test('should accept valid pagination config', () => {
    const result = Schema.decodeSync(DataTablePaginationSchema)({
      pageSize: 25,
      position: 'bottom',
    })
    expect(result.pageSize).toBe(25)
    expect(result.position).toBe('bottom')
  })

  test('should accept empty object (all optional)', () => {
    const result = Schema.decodeSync(DataTablePaginationSchema)({})
    expect(result).toBeDefined()
  })

  test('should reject non-positive pageSize', () => {
    expect(() =>
      Schema.decodeSync(DataTablePaginationSchema)({
        pageSize: 0,
      })
    ).toThrow()
  })

  test('accepts the 100-row ceiling itself', () => {
    const result = Schema.decodeSync(DataTablePaginationSchema)({
      pageSize: 100,
    })
    expect(result.pageSize).toBe(100)
  })

  test('refuses a pageSize above the ceiling, naming both numbers', () => {
    expect(() => Schema.decodeSync(DataTablePaginationSchema)({ pageSize: 150 })).toThrow(
      /pageSize 150 is above the 100 rows per page/
    )
  })

  test('declares no pageSizeOptions: the engine offers the sizes', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTablePaginationSchema, { onExcessProperty: 'error' })({
        pageSizeOptions: [25, 50],
      })
    ).toThrow()
  })
})

describe('isWithinPageWindow', () => {
  test('publishes the ceiling as a JSON Schema maximum', () => {
    const document = Schema.toJsonSchemaDocument(
      Schema.Finite.pipe(Schema.check(isWithinPageWindow('pageSize')))
    )
    expect(JSON.stringify(document)).toContain('"maximum":100')
  })
})
