/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableCellColorsSchema } from './cell-colors'
import { TableSchema } from './table'

describe('TableCellColorsSchema', () => {
  test('accepts true and false, and nothing else', () => {
    expect(Schema.decodeResult(TableCellColorsSchema)(true)._tag).toBe('Success')
    expect(Schema.decodeResult(TableCellColorsSchema)(false)._tag).toBe('Success')
    expect(Schema.decodeUnknownResult(TableCellColorsSchema)('yes')._tag).toBe('Failure')
  })

  test('is accepted on a table', () => {
    const table = {
      id: 1,
      name: 'budgets',
      fields: [{ id: 1, name: 'amount', type: 'currency', currency: 'EUR' }],
      cellColors: true,
    }
    expect(Schema.decodeResult(TableSchema)(table)._tag).toBe('Success')
  })
})
