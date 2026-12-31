/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateAlterColumnTypeStatement } from './column-type-conversion'
import {
  doesColumnTypeMatch,
  findDriftedFormulaColumns,
  findOneAccountListColumns,
} from './type-utils'
import type { Fields } from '@/domain/models/app/tables/fields'

const fields = [
  { id: 1, name: 'quantity', type: 'integer' },
  { id: 2, name: 'subtotal', type: 'formula', formula: 'quantity * 2', resultType: 'number' },
  { id: 3, name: 'total', type: 'formula', formula: 'subtotal + 5', resultType: 'number' },
  { id: 4, name: 'label', type: 'formula', formula: "'Qty ' || quantity", resultType: 'string' },
  { id: 5, name: 'due', type: 'formula', formula: 'CURRENT_DATE', resultType: 'date' },
  { id: 6, name: 'bulk', type: 'formula', formula: 'quantity > 10', resultType: 'boolean' },
  {
    id: 7,
    name: 'words',
    type: 'formula',
    formula: "STRING_TO_ARRAY(label, ' ')",
    resultType: 'number',
  },
] as unknown as Fields

/** The catalog of a table whose formula columns an earlier version left as the config declares. */
const current = new Map([
  ['quantity', 'integer'],
  ['subtotal', 'numeric'],
  ['total', 'numeric'],
  ['label', 'text'],
  ['due', 'date'],
  ['bulk', 'boolean'],
  ['words', 'ARRAY'],
])

describe('formula column types', () => {
  test('a formula column is measured against its resultType, not the TEXT of a formula', () => {
    const [, subtotal, , label, due, bulk] = fields
    expect(doesColumnTypeMatch(subtotal!, 'numeric')).toBe(true)
    expect(doesColumnTypeMatch(subtotal!, 'text')).toBe(false)
    expect(doesColumnTypeMatch(label!, 'text')).toBe(true)
    expect(doesColumnTypeMatch(due!, 'date')).toBe(true)
    expect(doesColumnTypeMatch(bulk!, 'boolean')).toBe(true)
  })

  test('a table whose formula columns are of their declared types has no drift', () => {
    expect(findDriftedFormulaColumns(fields, current)).toEqual([])
  })

  test('the numeric, date and boolean formula columns an earlier version turned into TEXT drift', () => {
    const converted = new Map([
      ...current,
      ['subtotal', 'text'],
      ['total', 'text'],
      ['due', 'text'],
      ['bulk', 'text'],
    ])
    expect(findDriftedFormulaColumns(fields, converted)).toEqual([
      'subtotal',
      'total',
      'due',
      'bulk',
    ])
  })

  test('an array formula, a column the table lacks and a field that is not a formula never drift', () => {
    const catalog = new Map([
      ['quantity', 'text'],
      ['words', 'ARRAY'],
    ])
    expect(findDriftedFormulaColumns(fields, catalog)).toEqual([])
  })
})

describe('findOneAccountListColumns', () => {
  const listFields = [
    { id: 1, name: 'crew', type: 'user', allowMultiple: true },
    { id: 2, name: 'lead', type: 'user' },
  ] as unknown as readonly Fields[number][]

  test('names a list field whose live column still stores one account', () => {
    const live = new Map([
      ['crew', 'text'],
      ['lead', 'text'],
    ])
    expect(findOneAccountListColumns(listFields, live)).toEqual(['crew'])
  })

  test('names nothing once the column is a list, or when the catalog does not know it', () => {
    expect(findOneAccountListColumns(listFields, new Map([['crew', 'ARRAY']]))).toEqual([])
    expect(findOneAccountListColumns(listFields, new Map())).toEqual([])
  })
})

describe('a duration column an earlier version stored as an interval (interval → integer)', () => {
  const prep = { id: 2, name: 'prep_time', type: 'duration' } as unknown as Fields[number]
  const rest = {
    id: 3,
    name: 'rest_time',
    type: 'duration',
    default: 600,
  } as unknown as Fields[number]

  test('the live interval no longer matches the integer a duration declares', () => {
    expect(doesColumnTypeMatch(prep, 'interval')).toBe(false)
    expect(doesColumnTypeMatch(prep, 'integer')).toBe(true)
  })

  test('converts the value through its epoch, rounded to the whole second', () => {
    expect(generateAlterColumnTypeStatement('recipes', prep, 'interval')).toBe(
      'ALTER TABLE recipes ALTER COLUMN prep_time DROP DEFAULT, ' +
        'ALTER COLUMN prep_time TYPE INTEGER USING ROUND(EXTRACT(EPOCH FROM prep_time))::INTEGER'
    )
  })

  test('drops the interval default before the cast and sets it again as seconds', () => {
    const statement = generateAlterColumnTypeStatement('recipes', rest, 'interval')
    expect(statement).toBe(
      'ALTER TABLE recipes ALTER COLUMN rest_time DROP DEFAULT, ' +
        'ALTER COLUMN rest_time TYPE INTEGER USING ROUND(EXTRACT(EPOCH FROM rest_time))::INTEGER, ' +
        'ALTER COLUMN rest_time SET DEFAULT 600'
    )
  })
})
