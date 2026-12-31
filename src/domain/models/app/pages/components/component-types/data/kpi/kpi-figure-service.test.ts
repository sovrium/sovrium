/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aggregateKpi, figureOfAggregateAnswer, formatKpiValue } from './kpi-figure-service'

describe('formatKpiValue (bytes)', () => {
  const BYTE_UNIT_RE = /^\d[\d.,]*\s?(B|KB|MB|GB|o|Ko|Mo|Go)$/

  test('renders 0 bytes as a unit-suffixed human value (never a bare digit)', () => {
    const out = formatKpiValue(0, { type: 'bytes' })
    expect(out).toBe('0 B')
    expect(out).toMatch(BYTE_UNIT_RE)
  })

  test('moves into the next unit at the kilobyte/megabyte/gigabyte boundaries', () => {
    expect(formatKpiValue(1536, { type: 'bytes' })).toBe('1.5 KB')
    expect(formatKpiValue(5 * 1024 * 1024, { type: 'bytes' })).toBe('5 MB')
    expect(formatKpiValue(3 * 1024 * 1024 * 1024, { type: 'bytes' })).toBe('3 GB')
    expect(formatKpiValue(1536, { type: 'bytes' }, 'fr-FR')).toBe('1,5 ko')
  })

  test('non-finite byte counts degrade to a neutral zero-byte value', () => {
    expect(formatKpiValue(Number.NaN, { type: 'bytes' })).toBe('0 B')
  })

  test('the existing number/currency/compact formats are unchanged', () => {
    expect(formatKpiValue(1500, { type: 'number' })).toBe('1,500')
    expect(formatKpiValue(1500, { type: 'currency', options: { currency: 'USD' } })).toBe(
      '$1,500.00'
    )
    expect(formatKpiValue(12_000, { type: 'compact' })).toBe('12K')
  })
})

describe('formatKpiValue (currency and compact, page locale and field precision)', () => {
  const EUR_WHOLE = { currency: 'EUR', precision: 0 } as const
  const eur = { type: 'currency', options: { currency: 'EUR' } } as const

  test('a whole-euro field reads grouped euros with no cents on an English page', () => {
    expect(formatKpiValue(667_000, eur, 'en-US', EUR_WHOLE)).toBe('€667,000')
  })

  test('the same field is written the French way on a French page', () => {
    const expected = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: 'EUR',
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    }).format(667_000)
    expect(formatKpiValue(667_000, eur, 'fr-FR', EUR_WHOLE)).toBe(expected)
  })

  test('a declared thousands separator holds on any page, the symbol where the page puts it', () => {
    const display = { ...EUR_WHOLE, thousandsSeparator: 'comma' } as const
    expect(formatKpiValue(667_000, eur, 'en-US', display)).toBe('€667,000')
    expect(formatKpiValue(667_000, eur, 'fr-FR', display)).toMatch(/^667,000\s€$/u)
  })

  test('the declared currency option wins over the field currency', () => {
    const usd = { type: 'currency', options: { currency: 'USD' } } as const
    expect(formatKpiValue(1500, usd, 'en-US', EUR_WHOLE)).toBe('$1,500')
  })

  test('compact follows the page language', () => {
    const expected = new Intl.NumberFormat('fr-FR', { notation: 'compact' }).format(1_200_000)
    expect(formatKpiValue(1_200_000, { type: 'compact' }, 'fr-FR')).toBe(expected)
  })
})

describe('formatKpiValue (number, page locale)', () => {
  test('applies the declared fraction digits', () => {
    expect(
      formatKpiValue(493.875, { type: 'number', options: { maximumFractionDigits: '1' } })
    ).toBe('493.9')
    expect(
      formatKpiValue(1975.5, { type: 'number', options: { maximumFractionDigits: '0' } })
    ).toBe('1,976')
  })

  test('writes the figure in the page language', () => {
    const fr = formatKpiValue(
      493.875,
      { type: 'number', options: { maximumFractionDigits: '1' } },
      'fr-FR'
    )
    expect(fr).toBe('493,9')
    expect(formatKpiValue(1976, { type: 'number' }, 'fr-FR')).toMatch(/^1\s976$/)
  })

  test('an unusable option or locale degrades instead of throwing', () => {
    expect(formatKpiValue(1.25, { type: 'number', options: { maximumFractionDigits: 'x' } })).toBe(
      '1.25'
    )
    expect(formatKpiValue(1500, { type: 'number' }, 'not a tag!')).toBe('1,500')
  })
})

/** A fraction as a French page writes it as a percent. */
const frenchPercent = (value: number, digits: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: digits }).format(value)

describe('formatKpiValue (percentage)', () => {
  test('a percentage reads in the page language', () => {
    expect(formatKpiValue(66.7, { type: 'percentage' }, 'fr-FR')).toBe(frenchPercent(0.667, 1))
    expect(formatKpiValue(66.7, { type: 'percentage' }, 'fr-FR')).toMatch(/^66,7\s%$/u)
    expect(formatKpiValue(0.952, { type: 'percentage', options: { scale: '100' } }, 'fr-FR')).toBe(
      frenchPercent(0.95, 0)
    )
  })

  test('formats a value verbatim (no scale) with a trailing %', () => {
    expect(formatKpiValue(95, { type: 'percentage' })).toBe('95%')
    // The unscaled path prints fractional input as it stands, with no rounding.
    expect(formatKpiValue(12.5, { type: 'percentage' })).toBe('12.5%')
  })

  test('scale: "100" renders a 0–1 fraction as a whole percent', () => {
    expect(formatKpiValue(0.95, { type: 'percentage', options: { scale: '100' } })).toBe('95%')
    // Rounds the scaled value to a whole percent.
    expect(formatKpiValue(0.952, { type: 'percentage', options: { scale: '100' } })).toBe('95%')
    expect(formatKpiValue(1, { type: 'percentage', options: { scale: '100' } })).toBe('100%')
    expect(formatKpiValue(0, { type: 'percentage', options: { scale: '100' } })).toBe('0%')
  })

  test('a non-numeric or zero scale falls back to the unscaled value', () => {
    expect(formatKpiValue(95, { type: 'percentage', options: { scale: 'oops' } })).toBe('95%')
    expect(formatKpiValue(95, { type: 'percentage', options: { scale: '0' } })).toBe('95%')
  })

  test('declared fraction digits round the percentage as they round a number', () => {
    const ratio = (200 / 3) as number
    const at = (max: string) =>
      formatKpiValue(ratio, { type: 'percentage', options: { maximumFractionDigits: max } })
    expect(at('1')).toBe('66.7%')
    expect(at('0')).toBe('67%')
    expect(
      formatKpiValue(0.5, {
        type: 'percentage',
        options: { scale: '100', minimumFractionDigits: '1' },
      })
    ).toBe('50.0%')
    expect(
      formatKpiValue(0.9526, {
        type: 'percentage',
        options: { scale: '100', maximumFractionDigits: '1' },
      })
    ).toBe('95.3%')
  })
})

describe('aggregateKpi', () => {
  const records = [{ amount: 1200 }, { amount: 800 }, { amount: 'n/a' }]

  test('counts every record, whatever its field', () => {
    expect(aggregateKpi(records, { function: 'count' })).toBe(3)
  })

  test('reduces the finite values of the field', () => {
    expect(aggregateKpi(records, { function: 'sum', field: 'amount' })).toBe(2000)
    expect(aggregateKpi(records, { function: 'avg', field: 'amount' })).toBe(1000)
    expect(aggregateKpi(records, { function: 'max', field: 'amount' })).toBe(1200)
  })

  test('answers no figure of its own for a ratio, which only the aggregate read counts', () => {
    expect(aggregateKpi(records, { function: 'ratio' })).toBe(0)
  })
})

describe('figureOfAggregateAnswer', () => {
  test('reads the figure of its function off the aggregate answer', () => {
    expect(figureOfAggregateAnswer({ aggregations: { count: 4 } }, { function: 'count' })).toBe(4)
    expect(
      figureOfAggregateAnswer({ aggregations: { sum: '11000' } }, { function: 'sum', field: 'a' })
    ).toBe(11_000)
  })

  test('answers no figure for an average over none, and 0 for a sum over none', () => {
    expect(
      figureOfAggregateAnswer({ aggregations: { avg: null } }, { function: 'avg', field: 'a' })
    ).toBeNull()
    expect(
      figureOfAggregateAnswer({ aggregations: { sum: null } }, { function: 'sum', field: 'a' })
    ).toBe(0)
  })

  test('draws nothing for a ratio or an answer naming no figure', () => {
    expect(
      figureOfAggregateAnswer({ ratio: { percent: 50 } }, { function: 'ratio' })
    ).toBeUndefined()
    expect(figureOfAggregateAnswer({ error: 'x' }, { function: 'count' })).toBeUndefined()
  })
})
