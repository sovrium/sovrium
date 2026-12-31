/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isEmptyCell, isEmptyValue } from './empty-value'

describe('isEmptyValue', () => {
  test('missing, null, empty text, empty list and empty object are empty', () => {
    expect(isEmptyValue(undefined)).toBe(true)
    expect(isEmptyValue(null)).toBe(true)
    expect(isEmptyValue('')).toBe(true)
    expect(isEmptyValue([])).toBe(true)
    expect(isEmptyValue({})).toBe(true)
    expect(isEmptyValue(Object.create(null) as object)).toBe(true)
  })

  test('an object with a key and a list with an entry are values, whatever they hold', () => {
    expect(isEmptyValue({ a: null })).toBe(false)
    expect(isEmptyValue({ record: undefined, records: [] })).toBe(false)
    expect(isEmptyValue([null])).toBe(false)
    expect(isEmptyValue([''])).toBe(false)
  })

  test('zero, false and a blank space are values', () => {
    expect(isEmptyValue(0)).toBe(false)
    expect(isEmptyValue(false)).toBe(false)
    expect(isEmptyValue(' ')).toBe(false)
  })

  test('the texts "[]", "{}" and "null" are values: a stored cell is judged by isEmptyCell', () => {
    expect(isEmptyValue('[]')).toBe(false)
    expect(isEmptyValue('{}')).toBe(false)
    expect(isEmptyValue('null')).toBe(false)
  })

  test('a non-plain object is never empty', () => {
    expect(isEmptyValue(new Date(0))).toBe(false)
    expect(isEmptyValue(new Map())).toBe(false)
  })
})

describe('isEmptyCell', () => {
  test('the stored texts of an empty list and object are empty, as the SQL filter reads them', () => {
    expect(isEmptyCell('[]')).toBe(true)
    expect(isEmptyCell('{}')).toBe(true)
  })

  test('it applies the one rule to every other value', () => {
    expect(isEmptyCell(null)).toBe(true)
    expect(isEmptyCell('')).toBe(true)
    expect(isEmptyCell([])).toBe(true)
    expect(isEmptyCell({})).toBe(true)
    expect(isEmptyCell('{"a":null}')).toBe(false)
    expect(isEmptyCell('[null]')).toBe(false)
    expect(isEmptyCell('null')).toBe(false)
    expect(isEmptyCell(0)).toBe(false)
    expect(isEmptyCell(['bug'])).toBe(false)
  })
})
