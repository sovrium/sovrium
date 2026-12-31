/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { finiteValuesAt, reduceNumericValues } from './numeric-aggregate'

describe('finiteValuesAt', () => {
  test('keeps numbers and numeric text, in row order', () => {
    const rows = [{ amount: 12 }, { amount: '3.5' }, { amount: ' 4 ' }]
    expect(finiteValuesAt(rows, 'amount')).toEqual([12, 3.5, 4])
  })

  test('never reads a boolean as 0 or 1', () => {
    const rows = [{ done: false }, { done: true }]
    expect(finiteValuesAt(rows, 'done')).toEqual([])
  })

  test('never reads an empty or filled multi-value cell as a number', () => {
    const rows = [{ tags: [] }, { tags: ['7'] }, { tags: {} }]
    expect(finiteValuesAt(rows, 'tags')).toEqual([])
  })

  test('skips blank, absent, null, non-numeric and non-finite values', () => {
    const rows = [
      { amount: '' },
      { amount: '   ' },
      { amount: null },
      {},
      { amount: 'n/a' },
      { amount: Number.NaN },
      { amount: Number.POSITIVE_INFINITY },
      { amount: 'Infinity' },
    ]
    expect(finiteValuesAt(rows, 'amount')).toEqual([])
  })
})

describe('reduceNumericValues', () => {
  test('sums, averages and bounds a list of numbers', () => {
    const values = [12, 3, 6]
    expect(reduceNumericValues('sum', values)).toBe(21)
    expect(reduceNumericValues('avg', values)).toBe(7)
    expect(reduceNumericValues('min', values)).toBe(3)
    expect(reduceNumericValues('max', values)).toBe(12)
  })

  test('answers no figure over no numbers, for every function', () => {
    expect(reduceNumericValues('sum', [])).toBeUndefined()
    expect(reduceNumericValues('avg', [])).toBeUndefined()
    expect(reduceNumericValues('min', [])).toBeUndefined()
    expect(reduceNumericValues('max', [])).toBeUndefined()
  })

  test('bounds a column too long to spread into an argument list', () => {
    const values = Array.from({ length: 300_000 }, (_, index) => index)
    expect(reduceNumericValues('min', values)).toBe(0)
    expect(reduceNumericValues('max', values)).toBe(299_999)
  })

  test('a column of booleans and empty multi-values has no figure, not a zero', () => {
    const rows = [{ amount: false }, { amount: [] }, { amount: true }]
    expect(reduceNumericValues('avg', finiteValuesAt(rows, 'amount'))).toBeUndefined()
  })
})
