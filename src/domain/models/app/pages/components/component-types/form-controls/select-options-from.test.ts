/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SelectOptionsFromSchema } from './select-options-from'

/**
 * Boot decodes with `onExcessProperty: 'error'`; a bare decoder STRIPS excess
 * keys, so a rejection asserted with it would pass vacuously.
 */
const decode = Schema.decodeUnknownSync(SelectOptionsFromSchema, { onExcessProperty: 'error' })

describe('SelectOptionsFromSchema', () => {
  test('decodes a declared table and one of its fields', () => {
    expect(decode({ table: 'tickets', field: 'status' })).toEqual({
      table: 'tickets',
      field: 'status',
    })
  })

  test('decodes a table taken from the page address', () => {
    expect(decode({ table: '$param.table', field: 'status' }).table).toBe('$param.table')
  })

  test('requires the field — a table alone names no option list', () => {
    expect(() => decode({ table: 'tickets' })).toThrow(/field/)
  })

  test('requires the table', () => {
    expect(() => decode({ field: 'status' })).toThrow(/table/)
  })

  test('refuses empty names', () => {
    expect(() => decode({ table: '', field: 'status' })).toThrow()
    expect(() => decode({ table: 'tickets', field: '' })).toThrow()
  })

  test('refuses the rows-oriented keys of a dataSource binding', () => {
    // A declared option list has its own order and length; a `limit` or a
    // `sort` here would validate and do nothing.
    expect(() => decode({ table: 'tickets', field: 'status', limit: 10 })).toThrow()
    expect(() => decode({ table: 'tickets', field: 'status', displayField: 'name' })).toThrow()
  })
})
