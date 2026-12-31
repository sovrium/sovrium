/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SpreadsheetTypeLiteral, spreadsheetFields } from './fields'

const SheetComponent = Schema.Struct({ type: SpreadsheetTypeLiteral, ...spreadsheetFields })

describe('spreadsheet component fields', () => {
  const decode = Schema.decodeUnknownSync(SheetComponent)

  test('accepts the component bound to a record of the page path', () => {
    const component = {
      type: 'spreadsheet',
      table: 'budgets',
      record: '$param.id',
      field: 'workbook',
    } as const
    expect(decode(component)).toEqual(component)
  })

  test('requires the table, the record and the field', () => {
    expect(() => decode({ type: 'spreadsheet', table: 'budgets', record: '$param.id' })).toThrow()
    expect(() => decode({ type: 'spreadsheet', table: 'budgets', field: 'workbook' })).toThrow()
    expect(() => decode({ type: 'spreadsheet', record: '$param.id', field: 'workbook' })).toThrow()
  })
})
