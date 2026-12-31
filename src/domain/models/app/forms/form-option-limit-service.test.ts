/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  chosenLimitedOptions,
  firstSoldOutChoice,
  hasOptionLimits,
  limitedOptionsOf,
  optionStockCarried,
  optionStockOf,
  withOptionStock,
} from './form-option-limit-service'

const form = {
  submitTo: { mapping: { slot: 'session' } },
  fields: [
    { kind: 'standalone', name: 'full_name' },
    {
      kind: 'standalone',
      name: 'slot',
      options: [{ value: 'pottery', limit: 2, showRemaining: true }, { value: 'weaving' }],
    },
    {
      kind: 'table-field',
      column: 'extras',
      options: [{ value: 'lunch', limit: 1 }],
    },
  ],
}

describe('limitedOptionsOf', () => {
  test('lists every limited option under the key its answer is stored under', () => {
    expect(limitedOptionsOf(form)).toEqual([
      { name: 'slot', key: 'session', value: 'pottery', limit: 2, showRemaining: true },
      { name: 'extras', key: 'extras', value: 'lunch', limit: 1, showRemaining: false },
    ])
    expect(hasOptionLimits(form)).toBe(true)
    expect(hasOptionLimits({ submitTo: {}, fields: [] })).toBe(false)
  })
})

describe('chosenLimitedOptions', () => {
  test('reads a single value and a list', () => {
    expect(chosenLimitedOptions(form, { session: 'pottery', extras: ['lunch'] })).toHaveLength(2)
    expect(chosenLimitedOptions(form, { session: 'weaving' })).toEqual([])
  })
})

describe('optionStockOf and firstSoldOutChoice', () => {
  test('counts what is left, never below zero, and finds a sold-out choice', () => {
    expect(optionStockOf(form, [1, 3]).map((stock) => stock.remaining)).toEqual([1, 0])
    expect(firstSoldOutChoice(form, { session: 'pottery' }, [2, 0])?.value).toBe('pottery')
    expect(firstSoldOutChoice(form, { session: 'pottery' }, [1, 0])).toBeUndefined()
  })
})

describe('withOptionStock', () => {
  test('carries the stock on a copy of the form, and none when empty', () => {
    const stock = optionStockOf(form, [0, 0])
    const served = withOptionStock(form, stock)
    expect(optionStockCarried(served)).toEqual(stock)
    expect(withOptionStock(form, [])).toBe(form)
    expect(optionStockCarried(form)).toEqual([])
  })
})
