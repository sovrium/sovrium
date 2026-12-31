/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { currencySignOf, formatGroupedAmount, parseGroupedAmount } from './grouped-amount'

describe('formatGroupedAmount', () => {
  test('groups an amount as the page reads numbers', () => {
    expect(formatGroupedAmount('12480', 'en-GB')).toBe('12,480')
    expect(formatGroupedAmount('12480', 'fr-FR')).toBe('12\u202F480')
  })

  test('keeps the fraction as stored', () => {
    expect(formatGroupedAmount('9450.5', 'en-GB')).toBe('9,450.5')
    expect(formatGroupedAmount('9450.50', 'de-DE')).toBe('9.450,50')
  })

  test('returns a value that is not a number as written', () => {
    expect(formatGroupedAmount('', 'en-GB')).toBe('')
    expect(formatGroupedAmount('twelve', 'en-GB')).toBe('twelve')
  })
})

describe('parseGroupedAmount', () => {
  test('reads grouped input as the plain number stored', () => {
    expect(parseGroupedAmount('9,450.50', 'en-GB')).toBe('9450.5')
    expect(parseGroupedAmount('12 480,25', 'fr-FR')).toBe('12480.25')
    expect(parseGroupedAmount('9.450,50', 'de-DE')).toBe('9450.5')
    expect(parseGroupedAmount('-1,200', 'en-US')).toBe('-1200')
  })

  test('returns text that does not read as a number as typed', () => {
    expect(parseGroupedAmount('', 'en-GB')).toBe('')
    expect(parseGroupedAmount('12abc', 'en-GB')).toBe('12abc')
  })

  test('survives a malformed page locale', () => {
    expect(parseGroupedAmount('1,234', 'not a locale!')).toBe('1234')
  })
})

describe('currencySignOf', () => {
  test('names the sign a page writes the currency with, and where', () => {
    expect(currencySignOf('EUR', 'en-GB')).toEqual({ symbol: '€', before: true })
    expect(currencySignOf('EUR', 'fr-FR')).toEqual({ symbol: '€', before: false })
    expect(currencySignOf('USD', 'en-US')).toEqual({ symbol: '$', before: true })
  })

  test('reads an unknown code as written', () => {
    expect(currencySignOf('nope', 'en-GB')).toEqual({ symbol: 'nope', before: true })
  })
})
