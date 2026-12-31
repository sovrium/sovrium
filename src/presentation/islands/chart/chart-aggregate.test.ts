/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  aggregateRecords,
  decorateCategories,
  orderCategories,
  type ChartCategoryOption,
} from './chart-aggregate'

const keys = (data: readonly { readonly key: string }[]): readonly string[] =>
  data.map((datum) => datum.key)

describe('orderCategories', () => {
  // Stored values sort z-a-m; the labels a reader sees sort Apple, Mango, Zebra.
  const options: readonly ChartCategoryOption[] = [
    { value: 'z', label: 'Apple' },
    { value: 'a', label: 'Zebra' },
    { value: 'm', label: 'Mango' },
  ]
  const data = [
    { key: 'a', value: 3 },
    { key: 'm', value: 1 },
    { key: 'z', value: 2 },
  ]

  test('label order sorts the names shown, not the stored values', () => {
    expect(keys(orderCategories(data, 'label', options))).toEqual(['z', 'm', 'a'])
  })

  test('label order breaks a tie between equal labels on the stored value', () => {
    const twins: readonly ChartCategoryOption[] = [
      { value: 'b', label: 'Same' },
      { value: 'a', label: 'Same' },
    ]
    const tied = [
      { key: 'b', value: 1 },
      { key: 'a', value: 1 },
    ]
    expect(keys(orderCategories(tied, 'label', twins))).toEqual(['a', 'b'])
  })

  test('a numeric grouping counts up; text keys keep the text order', () => {
    const scores = ['10', '2', '9.75', '8'].map((key) => ({ key, value: 1 }))
    expect(
      keys(orderCategories(scores, 'label', undefined, { fallback: 'label', numeric: true }))
    ).toEqual(['2', '8', '9.75', '10'])
    expect(keys(orderCategories(scores, 'label', undefined))).toEqual(['10', '2', '8', '9.75'])
  })

  test('with no order, declared options give the order', () => {
    expect(keys(orderCategories(data, undefined, options))).toEqual(['z', 'a', 'm'])
  })

  test('with no order and no options, the fallback applies', () => {
    expect(keys(orderCategories(data, undefined, undefined))).toEqual(['a', 'm', 'z'])
    expect(keys(orderCategories(data, undefined, undefined, 'value-desc'))).toEqual(['a', 'z', 'm'])
  })

  test('an undeclared category follows the declared ones', () => {
    const extra = [...data, { key: 'b', value: 9 }]
    expect(keys(orderCategories(extra, 'option', options))).toEqual(['z', 'a', 'm', 'b'])
  })
})

describe('aggregateRecords', () => {
  test('names a category by the label the records API resolved, keyed by the stored value', () => {
    const records = [
      { owner: 'u-2', value: 18, _display: { owner: 'Jonas Weber' } },
      { owner: 'u-1', value: 32, _display: { owner: 'Camille Roux' } },
    ]
    expect(
      aggregateRecords(records, { function: 'sum', field: 'value', groupBy: 'owner' })
    ).toEqual([
      { key: 'u-1', value: 32, label: 'Camille Roux' },
      { key: 'u-2', value: 18, label: 'Jonas Weber' },
    ])
  })
})

describe('aggregateRecords — limit', () => {
  const sales = [
    { line: 'Bookbinding', amount: 5200 },
    { line: 'Restoration', amount: 3100 },
    { line: 'Gilding', amount: 1800 },
    { line: 'Boxes', amount: 600 },
    { line: 'Paper', amount: 300 },
  ] as never[]

  test('keeps the largest categories and folds the rest into one named sum, drawn last', () => {
    const data = aggregateRecords(sales, {
      function: 'sum',
      field: 'amount',
      groupBy: 'line',
      order: 'value-desc',
      limit: 2,
      otherLabel: 'Autres',
    })
    expect(data.map((datum) => datum.label ?? datum.key)).toEqual([
      'Bookbinding',
      'Restoration',
      'Autres',
    ])
    expect(data.at(-1)?.value).toBe(2700)
  })

  test('draws every category when there are no more than the limit', () => {
    const data = aggregateRecords(sales, {
      function: 'count',
      groupBy: 'line',
      limit: 5,
    })
    expect(data).toHaveLength(5)
  })
})

describe('decorateCategories', () => {
  const options: readonly ChartCategoryOption[] = [{ value: 'b', label: 'Binding', color: 'blue' }]

  test('gives a category its option label and colour', () => {
    expect(decorateCategories([{ key: 'b', value: 1 }], options)).toEqual([
      { key: 'b', value: 1, label: 'Binding', color: 'blue' },
    ])
  })

  test('keeps a colour the chart already painted on the datum', () => {
    expect(decorateCategories([{ key: 'b', value: 1, color: 'red' }], options)[0]?.color).toBe(
      'red'
    )
  })
})
