/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { flattenRecordFields } from './record-envelope'

/** Widens a literal so `toEqual` compares SHAPES, not the input's own type. */
const asRow = (value: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => value

describe('flattenRecordFields', () => {
  test('lifts the nested bag and drops the key it came from', () => {
    expect(flattenRecordFields(asRow({ id: 'r1', fields: { name: 'Alpha' } }))).toEqual({
      id: 'r1',
      name: 'Alpha',
    })
  })

  test('leaves an ARRAY-valued fields key alone', () => {
    // `/api/admin/tables` rows carry `fields: [...]` — field DEFINITIONS.
    // Flattening would spread array indices across the row.
    const row = { id: 't1', fields: [{ name: 'title' }] }
    expect(flattenRecordFields(row)).toBe(row)
  })

  test('leaves a row with no fields key untouched, by reference', () => {
    const row = { id: 'r1', status: 'ok' }
    expect(flattenRecordFields(row)).toBe(row)
  })

  test('a null fields value is not a bag', () => {
    const row = { id: 'r1', fields: null }
    expect(flattenRecordFields(row)).toBe(row)
  })

  test('the bag wins over a top-level key of the same name', () => {
    // Matches the DB-table fetch path, which spreads `fields` last.
    expect(flattenRecordFields(asRow({ name: 'envelope', fields: { name: 'field' } }))).toEqual({
      name: 'field',
    })
  })
})
