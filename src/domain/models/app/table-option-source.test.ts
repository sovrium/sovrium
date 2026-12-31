/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SelectOptionSourceSchema as PageReexport } from './pages/components/component-types/form-controls/select-option-source'
import {
  RecordLookupDefaultSchema,
  SELECT_OPTION_SOURCE_DEFAULT_LIMIT,
  SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD,
  SelectOptionSourceSchema,
} from './table-option-source'

const decode = Schema.decodeUnknownSync(SelectOptionSourceSchema)

describe('SelectOptionSourceSchema (app root)', () => {
  test('the page module re-export enforces the same contract — one declaration, two readers', () => {
    const decodePage = Schema.decodeUnknownSync(PageReexport)
    const binding = { table: 'programmes', displayField: 'name', limit: 1000 } as const
    expect(decodePage(binding)).toEqual(decode(binding))
    expect(() => decodePage({ table: 'programmes', displayField: 'name', limit: 1001 })).toThrow()
  })

  test('decodes a full binding', () => {
    const binding = {
      table: 'programmes',
      displayField: 'name',
      valueField: 'code',
      filter: [{ field: 'active', operator: 'eq', value: true }],
      sort: [{ field: 'name', direction: 'asc' }],
      limit: 50,
    } as const
    expect(decode(binding)).toEqual(binding)
  })

  test('refuses a limit above the 1000 ceiling', () => {
    expect(() => decode({ table: 'programmes', displayField: 'name', limit: 1001 })).toThrow()
  })

  test('defaults are `id` and 100', () => {
    expect(SELECT_OPTION_SOURCE_DEFAULT_VALUE_FIELD).toBe('id')
    expect(SELECT_OPTION_SOURCE_DEFAULT_LIMIT).toBe(100)
  })
})

describe('RecordLookupDefaultSchema', () => {
  const decode = Schema.decodeUnknownSync(RecordLookupDefaultSchema)

  test('decodes a table and one condition', () => {
    expect(
      decode({
        lookup: { table: 'products', where: { field: 'name', operator: 'eq', value: 'Temps' } },
      }).lookup.table
    ).toBe('products')
  })

  test('refuses an empty table name and an unknown operator', () => {
    expect(() =>
      decode({ lookup: { table: '', where: { field: 'name', operator: 'eq', value: 'Temps' } } })
    ).toThrow()
    expect(() =>
      decode({
        lookup: { table: 'products', where: { field: 'name', operator: 'like', value: 'T' } },
      })
    ).toThrow()
  })
})
