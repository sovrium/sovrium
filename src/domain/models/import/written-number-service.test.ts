/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readNumberText, writtenNumber } from './written-number-service'

describe('writtenNumber', () => {
  test('reads what can only be read one way', () => {
    expect(writtenNumber('4800')).toBe(4800)
    expect(writtenNumber('1250.50')).toBe(1250.5)
    expect(writtenNumber('1250,50')).toBe(1250.5)
    expect(writtenNumber('1 250,50 €')).toBe(1250.5)
    expect(writtenNumber('1 250,500')).toBe(1250.5)
    expect(writtenNumber('$1,250.50')).toBe(1250.5)
    expect(writtenNumber('1.250.000')).toBe(1_250_000)
    expect(writtenNumber("CHF 12'000")).toBe(12_000)
    expect(writtenNumber('-0.125')).toBe(-0.125)
  })

  test('refuses what could be two numbers, and what is none', () => {
    expect(writtenNumber('1,250')).toBeUndefined()
    expect(writtenNumber('1.250')).toBeUndefined()
    expect(writtenNumber('around 300, to be agreed')).toBeUndefined()
    expect(writtenNumber('12 rue de la Paix')).toBeUndefined()
    expect(writtenNumber('')).toBeUndefined()
  })
})

describe('readNumberText', () => {
  test('says which decimal mark a text shows, and none for one without decimals', () => {
    expect(readNumberText('12,5')).toEqual({ kind: 'one', plain: '12.5', shows: 'decimal-comma' })
    expect(readNumberText('1.250.000')).toMatchObject({ shows: 'decimal-comma' })
    expect(readNumberText('1 250,500')).toMatchObject({ plain: '1250.500', shows: 'decimal-comma' })
    expect(readNumberText('$1,250.50')).toMatchObject({ plain: '1250.50', shows: 'decimal-point' })
    expect(readNumberText('1\u202f250')).toEqual({ kind: 'one', plain: '1250' })
  })

  test('gives both numbers of a text that could be two', () => {
    expect(readNumberText('1,250 \u20ac')).toEqual({
      ...{ kind: 'two', mark: ',', decimals: '1.250', thousands: '1250' },
    })
    expect(readNumberText('-1.250')).toMatchObject({ decimals: '-1.250', thousands: '-1250' })
    expect(readNumberText('about 3')).toBeUndefined()
  })
})
