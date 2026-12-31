/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatCurrencyValue, resolveCurrencyOptions } from './currency-format'

/** The glyph French `Intl` writes between an amount and its euro sign. */
const frenchEuroGap = (): string =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
    .formatToParts(1)
    .filter((part) => part.type === 'literal')
    .map((part) => part.value)
    .join('')

describe('formatCurrencyValue: defaults', () => {
  test('an undeclared currency falls back to USD, 2 decimals, comma grouping', () => {
    expect(formatCurrencyValue(10.1)).toBe('$10.10')
    expect(formatCurrencyValue(207.8)).toBe('$207.80')
    expect(formatCurrencyValue(1234.5)).toBe('$1,234.50')
  })

  test('an IEEE-754 running total rounds to the declared precision', () => {
    // Accumulated left to right this is 207.79999999999995, not 207.80: a
    // running total carries the binary artefact.
    const runningTotal = [10.1, 20.2, 30.3, 0.4, 100.5, 30.6, 15.7].reduce((a, b) => a + b, 0)
    expect(runningTotal).not.toBe(207.8)
    expect(formatCurrencyValue(runningTotal)).toBe('$207.80')

    // The same class of artefact on a larger total.
    const largerTotal = [18_700, 14.5, 0.25].reduce((a, b) => a + b, 0) + 0.000_000_000_000_1
    expect(formatCurrencyValue(largerTotal)).toBe('$18,714.75')
  })
})

describe('formatCurrencyValue: declared properties', () => {
  test('the declared code decides the symbol', () => {
    expect(formatCurrencyValue(0.35, { currency: 'EUR', precision: 2 })).toBe('€0.35')
    expect(formatCurrencyValue(7, { currency: 'GBP', precision: 2 })).toBe('£7.00')
  })

  test('an unnamed code prints verbatim rather than guessing a glyph', () => {
    expect(formatCurrencyValue(5, { currency: 'CHF', precision: 2 })).toBe('CHF5.00')
  })

  test('grouping and precision travel with the code', () => {
    expect(
      formatCurrencyValue(1234.5, {
        currency: 'EUR',
        precision: 2,
        thousandsSeparator: 'comma',
      })
    ).toBe('€1,234.50')
    expect(
      formatCurrencyValue(1234.5, { currency: 'EUR', precision: 2, thousandsSeparator: 'period' })
    ).toBe('€1.234,50')
    // Only `period` grouping flips the decimal glyph to a comma — a space
    // grouping leaves the two roles unambiguous, so the point stays a point.
    expect(
      formatCurrencyValue(1234.5, { currency: 'EUR', precision: 2, thousandsSeparator: 'space' })
    ).toBe('€1 234.50')
  })

  test('a zero-precision currency is grouped by default', () => {
    expect(formatCurrencyValue(1000, { currency: 'JPY', precision: 0 })).toBe('¥1,000')
    expect(formatCurrencyValue(48_500, { currency: 'EUR', precision: 0 })).toBe('€48,500')
  })

  test('a declared separator wins at zero precision, none included', () => {
    expect(
      formatCurrencyValue(48_500, { currency: 'EUR', precision: 0, thousandsSeparator: 'none' })
    ).toBe('€48500')
  })

  test('a non-English page locale groups and places the symbol in its own convention', () => {
    const french = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(48_500)
    expect(formatCurrencyValue(48_500, { currency: 'EUR', precision: 0 }, 'fr-FR')).toBe(french)
  })

  test('an English page locale keeps the hand-written output, symbol table included', () => {
    expect(formatCurrencyValue(48_500, { currency: 'EUR', precision: 2 }, 'en-US')).toBe(
      '€48,500.00'
    )
    expect(formatCurrencyValue(10, { currency: 'CAD', precision: 2 }, 'en-US')).toBe('$10.00')
  })

  test('a declared separator regroups the digits but the page language places the symbol', () => {
    // The space `Intl` puts between a French amount and its euro sign.
    const gap = frenchEuroGap()
    expect(
      formatCurrencyValue(
        48_500,
        { currency: 'EUR', precision: 0, thousandsSeparator: 'none' },
        'fr-FR'
      )
    ).toBe(`48500${gap}€`)
    expect(
      formatCurrencyValue(
        9600,
        { currency: 'EUR', precision: 0, thousandsSeparator: 'space' },
        'fr'
      )
    ).toBe(`9 600${gap}€`)
    expect(
      formatCurrencyValue(
        1234.5,
        { currency: 'EUR', precision: 2, thousandsSeparator: 'period' },
        'fr-FR'
      )
    ).toBe(`1.234,50${gap}€`)
  })

  test('a declared separator on a non-English page keeps the declared negative format', () => {
    const gap = frenchEuroGap()
    expect(
      formatCurrencyValue(
        -9600,
        { currency: 'EUR', precision: 0, thousandsSeparator: 'space' },
        'fr'
      )
    ).toBe(`-9 600${gap}€`)
    expect(
      formatCurrencyValue(
        -9600,
        {
          currency: 'EUR',
          precision: 0,
          thousandsSeparator: 'space',
          negativeFormat: 'parentheses',
        },
        'fr'
      )
    ).toBe(`(9 600${gap}€)`)
  })

  test('a declared separator and position together leave the page language nothing to decide', () => {
    expect(
      formatCurrencyValue(
        9600,
        { currency: 'EUR', precision: 0, thousandsSeparator: 'space', symbolPosition: 'before' },
        'fr'
      )
    ).toBe('€9 600')
  })

  test('a declared separator on an English page keeps the symbol first', () => {
    expect(
      formatCurrencyValue(
        9600,
        { currency: 'EUR', precision: 0, thousandsSeparator: 'space' },
        'en'
      )
    ).toBe('€9 600')
  })

  test('a declared symbol position keeps its meaning on a non-English page', () => {
    const grouped = new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(48_500)
    expect(
      formatCurrencyValue(48_500, { currency: 'EUR', precision: 0, symbolPosition: 'before' }, 'fr')
    ).toBe(`€${grouped}`)
  })

  test('a declared negative format wraps the page-language amount without moving its symbol', () => {
    const french = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(48_500)
    expect(
      formatCurrencyValue(-48_500, { currency: 'EUR', negativeFormat: 'parentheses' }, 'fr-FR')
    ).toBe(`(${french})`)
    expect(
      formatCurrencyValue(-48_500, { currency: 'EUR', negativeFormat: 'minus' }, 'fr-FR')
    ).toBe(`-${french}`)
  })

  test('an unknown currency code on a non-English page still groups the amount', () => {
    expect(formatCurrencyValue(48_500, { currency: 'BITCOIN', precision: 0 }, 'fr-FR')).toBe(
      'BITCOIN48,500'
    )
  })

  test('a malformed locale tag falls back to the hand-written path', () => {
    expect(formatCurrencyValue(48_500, { currency: 'EUR', precision: 0 }, 'not a tag')).toBe(
      '€48,500'
    )
  })

  test('symbolPosition moves the glyph after the number', () => {
    expect(
      formatCurrencyValue(12.4, { currency: 'EUR', precision: 2, symbolPosition: 'after' })
    ).toBe('12.40€')
  })

  test('negativeFormat chooses between a minus and parentheses', () => {
    expect(formatCurrencyValue(-5, { currency: 'USD', precision: 2 })).toBe('-$5.00')
    expect(
      formatCurrencyValue(-5, { currency: 'USD', precision: 2, negativeFormat: 'parentheses' })
    ).toBe('($5.00)')
  })
})

describe('resolveCurrencyOptions', () => {
  const display = { currency: 'EUR', precision: 2 } as const

  test('a currency field formats with its declared display properties', () => {
    expect(resolveCurrencyOptions({ type: 'currency', display })).toBe(display)
  })

  test('any other field formats with them when it declares a currency code', () => {
    expect(resolveCurrencyOptions({ type: 'formula', display })).toBe(display)
  })

  test('a field declaring no currency code falls back to the defaults', () => {
    expect(resolveCurrencyOptions({ type: 'number', display: { precision: 2 } })).toBeUndefined()
    expect(resolveCurrencyOptions({ type: 'number' })).toBeUndefined()
    expect(resolveCurrencyOptions(undefined)).toBeUndefined()
  })
})
