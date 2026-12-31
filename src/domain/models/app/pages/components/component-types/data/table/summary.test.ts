/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SummaryFunctionSchema, DataTableSummaryItemSchema } from './summary'

describe('SummaryFunctionSchema', () => {
  test('should accept valid summary functions', () => {
    const decode = Schema.decodeUnknownSync(SummaryFunctionSchema)
    expect(decode('count')).toBe('count')
    expect(decode('sum')).toBe('sum')
    expect(decode('avg')).toBe('avg')
    expect(decode('min')).toBe('min')
    expect(decode('max')).toBe('max')
  })

  test('should reject invalid function', () => {
    expect(() => Schema.decodeUnknownSync(SummaryFunctionSchema)('median')).toThrow()
  })
})

describe('DataTableSummaryItemSchema', () => {
  test('should accept valid summary item', () => {
    const result = Schema.decodeSync(DataTableSummaryItemSchema)({
      field: 'amount',
      function: 'sum',
      label: 'Revenue',
    })
    expect(result.field).toBe('amount')
    expect(result.function).toBe('sum')
  })

  test('should reject missing field', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataTableSummaryItemSchema)({
        function: 'count',
      })
    ).toThrow()
  })
})
