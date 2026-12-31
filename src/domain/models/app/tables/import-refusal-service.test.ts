/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refusedRowsOf, takenValues } from './import-refusal-service'

describe('refusedRowsOf', () => {
  test('gathers the refusals of each row, a field told once by its first reason', () => {
    const refused = refusedRowsOf([
      { row: 3, reason: 'unclear', field: 'weight' },
      { row: 1, reason: 'invalid', field: 'email' },
      { row: 3, reason: 'invalid', field: 'weight' },
      { row: 3, reason: 'invalid', field: 'boxes' },
    ])
    expect(refused.get(1)).toEqual([{ row: 1, reason: 'invalid', field: 'email' }])
    expect(refused.get(3)?.map(({ field, reason }) => [field, reason])).toEqual([
      ['weight', 'unclear'],
      ['boxes', 'invalid'],
    ])
    expect(refused.has(0)).toBe(false)
  })

  test('tells each rule a row breaks, whatever field it is about', () => {
    const rule = { row: 0, reason: 'rule', field: 'boxes' } as const
    const refused = refusedRowsOf([
      { ...rule, message: 'At least one box.' },
      { ...rule, message: 'At most ten boxes.' },
      { ...rule, message: 'At least one box.' },
    ])
    expect(refused.get(0)?.map(({ message }) => message)).toEqual([
      'At least one box.',
      'At most ten boxes.',
    ])
  })
})

const rowsOf = (...values: readonly Readonly<Record<string, string>>[]) =>
  values.map((each, row) => ({ row, values: each }))
const refusedIn = (...input: Parameters<typeof takenValues>) =>
  takenValues(...input).map(({ row, field }) => [row, field])

describe('takenValues', () => {
  test('refuses a value a record holds, and every repeat of one but the first', () => {
    const rows = rowsOf({ ref: 'A' }, { ref: 'B' }, { ref: 'C' }, { ref: 'C' }, {})
    expect(refusedIn(rows, new Map([['ref', new Set(['A'])]]))).toEqual([
      [0, 'ref'],
      [3, 'ref'],
    ])
  })

  test('leaves the values of a refused row free for the next one giving them', () => {
    const rows = rowsOf({ ref: 'A', badge: '1' }, { ref: 'B', badge: '1' }, { ref: 'B' })
    expect(refusedIn(rows, new Map([['ref', new Set(['A'])]]))).toEqual([
      [0, 'ref'],
      [2, 'ref'],
    ])
  })

  test('tells the same value of two fields apart', () => {
    expect(refusedIn(rowsOf({ ref: '1' }, { badge: '1' }), new Map())).toEqual([])
  })
})
