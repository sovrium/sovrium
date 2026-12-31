/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  currencySymbolOf,
  inputComponentTypeOf,
  nativeInputTypeOf,
  numericAdornmentOf,
  numericStepOf,
  resolveTypedColumnConfig,
  toDateInputValue,
} from './field-control-attributes'

describe('nativeInputTypeOf', () => {
  test('types each typed column as its own native input', () => {
    expect(nativeInputTypeOf('decimal')).toBe('number')
    expect(nativeInputTypeOf('currency')).toBe('number')
    expect(nativeInputTypeOf('percentage')).toBe('number')
    expect(nativeInputTypeOf('date')).toBe('date')
    expect(nativeInputTypeOf('datetime')).toBe('datetime-local')
    expect(nativeInputTypeOf('email')).toBe('email')
  })

  test('keeps text for free text and for types outside the union', () => {
    expect(nativeInputTypeOf('single-line-text')).toBe('text')
    expect(nativeInputTypeOf('not-a-type')).toBe('text')
  })
})

describe('numericStepOf', () => {
  test('steps by one unit of the last stored decimal place', () => {
    expect(numericStepOf({ type: 'decimal', precision: 2 })).toBe('0.01')
    expect(numericStepOf({ type: 'percentage', precision: 1 })).toBe('0.1')
    expect(numericStepOf({ type: 'decimal', precision: 0 })).toBe('1')
  })

  test('steps an integer by one and leaves an undeclared precision unstepped', () => {
    expect(numericStepOf({ type: 'integer' })).toBe('1')
    expect(numericStepOf({ type: 'decimal' })).toBe('any')
  })

  test("falls back to the currency's own decimal places", () => {
    expect(numericStepOf({ type: 'currency', currency: 'EUR' })).toBe('0.01')
    expect(numericStepOf({ type: 'currency', currency: 'JPY' })).toBe('1')
  })
})

describe('numericAdornmentOf', () => {
  test('shows a percent sign after a percentage', () => {
    expect(numericAdornmentOf({ type: 'percentage' })).toEqual({ text: '%', position: 'after' })
  })

  test('shows the currency symbol on its declared side', () => {
    expect(numericAdornmentOf({ type: 'currency', currency: 'EUR' })).toEqual({
      text: '€',
      position: 'before',
    })
    expect(
      numericAdornmentOf({ type: 'currency', currency: 'EUR', symbolPosition: 'after' })?.position
    ).toBe('after')
  })

  test('adorns nothing else', () => {
    expect(numericAdornmentOf({ type: 'decimal' })).toBeUndefined()
  })
})

describe('currencySymbolOf', () => {
  test('falls back to the code for an unknown currency', () => {
    expect(currencySymbolOf('USD')).toBe('$')
    expect(currencySymbolOf('not-a-code')).toBe('not-a-code')
  })
})

describe('toDateInputValue', () => {
  test('keeps the calendar-date head of a stored value', () => {
    expect(toDateInputValue('2026-10-12')).toBe('2026-10-12')
    expect(toDateInputValue('2026-10-12T00:00:00.000Z')).toBe('2026-10-12')
    expect(toDateInputValue('soon')).toBe('')
  })
})

describe('inputComponentTypeOf', () => {
  test('names a text-like box `input`', () => {
    for (const type of ['text', 'email', 'url', 'tel', 'password', 'search']) {
      expect(inputComponentTypeOf(type)).toBe('input')
    }
  })

  test('names a typed control after the page component that draws it', () => {
    expect(inputComponentTypeOf('number')).toBe('number-input')
    expect(inputComponentTypeOf('date')).toBe('date-picker')
    expect(inputComponentTypeOf('datetime-local')).toBe('date-picker')
    expect(inputComponentTypeOf('checkbox')).toBe('checkbox')
    expect(inputComponentTypeOf('file')).toBe('file-upload')
  })

  test('names no control it does not know, rather than a wrong one', () => {
    for (const type of ['color', 'range', 'hidden', 'radio', 'phone', 'attachment']) {
      expect(inputComponentTypeOf(type)).toBeUndefined()
    }
  })

  test('reads no inherited key', () => {
    expect(inputComponentTypeOf('constructor')).toBeUndefined()
  })
})

describe('resolveTypedColumnConfig', () => {
  test('carries a number column its precision, bounds and currency', () => {
    expect(
      resolveTypedColumnConfig('currency', { precision: 2, min: 0, currency: 'EUR', label: 'x' })
    ).toEqual({ precision: 2, min: 0, currency: 'EUR' })
  })

  test('carries a rating its scale and glyph, and a datetime its time zone', () => {
    expect(resolveTypedColumnConfig('rating', { max: 5, style: 'stars' })).toEqual({
      max: 5,
      ratingStyle: 'stars',
    })
    expect(resolveTypedColumnConfig('datetime', { timeZone: 'Europe/Paris' })).toEqual({
      timeZone: 'Europe/Paris',
    })
  })

  test('returns an empty overlay for any other type or a mistyped key', () => {
    expect(resolveTypedColumnConfig('single-line-text', { precision: 2 })).toEqual({})
    expect(resolveTypedColumnConfig('decimal', { precision: '2' })).toEqual({})
  })
})
