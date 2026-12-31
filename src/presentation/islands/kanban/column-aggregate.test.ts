/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aggregateColumn, formatColumnFigure } from './column-aggregate'
import type { KanbanFormat } from './use-kanban-format'

const deals = [{ amount: 12_000 }, { amount: 3600 }, { amount: null }, { amount: '' }, {}]

const format = (currency?: { readonly currency: string; readonly precision: number }) =>
  ({
    locale: 'en-US',
    currencyOptionsFor: () => currency,
    fieldMeta: { rate: { type: 'percentage' } },
  }) as KanbanFormat

describe('aggregateColumn', () => {
  test('sums, averages and bounds the numbers a column holds, skipping empty values', () => {
    expect(aggregateColumn(deals, { field: 'amount', function: 'sum' })).toBe(15_600)
    expect(aggregateColumn(deals, { field: 'amount', function: 'avg' })).toBe(7800)
    expect(aggregateColumn(deals, { field: 'amount', function: 'min' })).toBe(3600)
    expect(aggregateColumn(deals, { field: 'amount', function: 'max' })).toBe(12_000)
  })

  test('counts the cards whose field holds a value', () => {
    expect(aggregateColumn(deals, { field: 'amount', function: 'count' })).toBe(2)
  })

  test('reads numeric text as a number and skips text that is not one', () => {
    const rows = [{ amount: '48500' }, { amount: 'n/a' }]
    expect(aggregateColumn(rows, { field: 'amount', function: 'sum' })).toBe(48_500)
  })

  test('skips booleans and empty multi-value cells instead of reading them as 0 or 1', () => {
    const rows = [
      { amount: 10 },
      { amount: false },
      { amount: true },
      { amount: [] },
      { amount: '  ' },
    ]
    expect(aggregateColumn(rows, { field: 'amount', function: 'sum' })).toBe(10)
    expect(aggregateColumn(rows, { field: 'amount', function: 'avg' })).toBe(10)
    expect(aggregateColumn(rows, { field: 'amount', function: 'min' })).toBe(10)
    expect(aggregateColumn(rows, { field: 'amount', function: 'max' })).toBe(10)
  })

  test('a column holding only booleans sums to zero and has no average', () => {
    const rows = [{ amount: true }, { amount: false }]
    expect(aggregateColumn(rows, { field: 'amount', function: 'sum' })).toBe(0)
    expect(aggregateColumn(rows, { field: 'amount', function: 'avg' })).toBeUndefined()
  })

  test('an empty column sums to zero and counts zero, but has no average or bound', () => {
    expect(aggregateColumn([], { field: 'amount', function: 'sum' })).toBe(0)
    expect(aggregateColumn([], { field: 'amount', function: 'count' })).toBe(0)
    expect(aggregateColumn([], { field: 'amount', function: 'avg' })).toBeUndefined()
    expect(aggregateColumn([], { field: 'amount', function: 'min' })).toBeUndefined()
    expect(aggregateColumn([], { field: 'amount', function: 'max' })).toBeUndefined()
  })
})

describe('formatColumnFigure', () => {
  test('writes a currency figure in the field’s own currency and precision', () => {
    const euro = format({ currency: 'EUR', precision: 2 })
    expect(formatColumnFigure(48_500, { field: 'amount', function: 'sum' }, euro)).toBe(
      '€48,500.00'
    )
  })

  test('writes a count as a number of cards, never in the field’s unit', () => {
    const euro = format({ currency: 'EUR', precision: 2 })
    expect(formatColumnFigure(2, { field: 'amount', function: 'count' }, euro)).toBe('2')
  })

  test('writes a percentage with its sign and any other number in the page language', () => {
    expect(formatColumnFigure(33.3333, { field: 'rate', function: 'avg' }, format())).toBe('33.33%')
    expect(formatColumnFigure(1234.5, { field: 'hours', function: 'sum' }, format())).toBe(
      '1,234.5'
    )
  })
})
