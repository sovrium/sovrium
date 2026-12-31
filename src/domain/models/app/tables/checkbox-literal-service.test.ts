/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  checkboxLiteralOf,
  fieldLiteralOf,
  filterWithFieldLiterals,
} from './checkbox-literal-service'

describe('checkboxLiteralOf', () => {
  test('reads every ticked spelling as true and every unticked one as false', () => {
    for (const ticked of [true, 1, 'true', '1', 't']) expect(checkboxLiteralOf(ticked)).toBe(true)
    for (const open of [false, 0, 'false', '0', 'f']) expect(checkboxLiteralOf(open)).toBe(false)
  })

  test('reads a driver bigint and a text in any case, trimmed', () => {
    expect(checkboxLiteralOf(BigInt(1))).toBe(true)
    expect(checkboxLiteralOf(BigInt(0))).toBe(false)
    expect(checkboxLiteralOf(' TRUE ')).toBe(true)
    expect(checkboxLiteralOf('False')).toBe(false)
  })

  test('reads anything else as no checkbox value', () => {
    for (const other of [null, undefined, 2, 'yes', '', []]) {
      expect(checkboxLiteralOf(other)).toBeUndefined()
    }
  })
})

describe('fieldLiteralOf', () => {
  test('reads a literal compared with a checkbox as a boolean, entry by entry for a list', () => {
    expect(fieldLiteralOf('checkbox', 1)).toBe(true)
    expect(fieldLiteralOf('checkbox', '0')).toBe(false)
    expect(fieldLiteralOf('boolean', 'true')).toBe(true)
    expect(fieldLiteralOf('checkbox', [1, 0])).toEqual([true, false])
  })

  test('leaves another type, an unknown field and a non-checkbox spelling as written', () => {
    expect(fieldLiteralOf('integer', 1)).toBe(1)
    expect(fieldLiteralOf(undefined, 1)).toBe(1)
    expect(fieldLiteralOf('checkbox', null)).toBeNull()
    expect(fieldLiteralOf('checkbox', 'maybe')).toBe('maybe')
  })
})

/** A filter entry as the page binding hands it over: the value is any literal. */
interface FilterEntry {
  readonly field: string
  readonly operator: string
  readonly value: unknown
}

describe('filterWithFieldLiterals', () => {
  const fields = [
    { name: 'done', type: 'checkbox' },
    { name: 'count', type: 'integer' },
  ]

  test('binds a checkbox literal as a boolean and keeps every other entry as written', () => {
    const count: FilterEntry = { field: 'count', operator: 'eq', value: 1 }
    const filter: readonly FilterEntry[] = [
      { field: 'done', operator: 'eq', value: 1 },
      count,
      { field: 'ghost', operator: 'eq', value: 1 },
    ]
    const out = filterWithFieldLiterals(filter, fields)
    expect(out).toEqual([
      { field: 'done', operator: 'eq', value: true },
      count,
      { field: 'ghost', operator: 'eq', value: 1 },
    ])
    expect(out[1]).toBe(count)
  })

  test('reads an absent filter as an empty one', () => {
    expect(filterWithFieldLiterals(undefined, fields)).toEqual([])
  })
})
