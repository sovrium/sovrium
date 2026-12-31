/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  currencySymbolOf,
  declaredOfFormats,
  isDayOnlyFormat,
  withXlsxFormats,
} from './xlsx-format-service'

describe('isDayOnlyFormat', () => {
  test('a day format with no time of day is day-only', () => {
    expect(isDayOnlyFormat('dd/mm/yyyy')).toBe(true)
    expect(isDayOnlyFormat('builtin:14')).toBe(true)
  })

  test('a format showing a time of day, or a built-in date-time, is not', () => {
    expect(isDayOnlyFormat('dd/mm/yyyy hh:mm')).toBe(false)
    expect(isDayOnlyFormat('builtin:22')).toBe(false)
    expect(isDayOnlyFormat('#,##0.00')).toBe(false)
  })
})

describe('currencySymbolOf', () => {
  test('reads a quoted or escaped symbol, and none from a plain number format', () => {
    expect(currencySymbolOf('#,##0.00\\ "€"')).toBe('€')
    expect(currencySymbolOf('[$$-409]#,##0.00')).toBe('$')
    expect(currencySymbolOf('#,##0.00')).toBeUndefined()
  })
})

describe('declaredOfFormats', () => {
  test('a column of day formats is a date; of one currency, a currency in its symbol', () => {
    expect(declaredOfFormats(['dd/mm/yyyy', 'dd/mm/yyyy'])).toEqual({ kind: 'date' })
    expect(declaredOfFormats(['#,##0.00 "€"'])).toEqual({
      kind: 'currency',
      options: { symbol: '€' },
    })
  })

  test('mixed symbols, no formats or other formats declare nothing', () => {
    expect(declaredOfFormats(['"€"0', '"$"0'])).toBeUndefined()
    expect(declaredOfFormats([])).toBeUndefined()
    expect(declaredOfFormats(['0.00%'])).toBeUndefined()
  })
})

describe('withXlsxFormats', () => {
  test('reads the body through each column’s formats and keeps the header', () => {
    const grid = [
      ['Spent on', 'Amount', 'Note'],
      ['2026-10-14T00:00:00.000Z', 89.5, 'Train'],
    ]
    const formats = new Map([
      [0, ['dd/mm/yyyy']],
      [1, ['#,##0.00 "€"']],
    ])
    expect(withXlsxFormats(grid, formats)).toEqual({
      grid: [
        ['Spent on', 'Amount', 'Note'],
        ['2026-10-14', '€89.5', 'Train'],
      ],
      declared: [{ kind: 'date' }, { kind: 'currency', options: { symbol: '€' } }, undefined],
    })
  })
})
