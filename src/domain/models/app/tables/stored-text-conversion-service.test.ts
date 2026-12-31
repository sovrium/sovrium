/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isConvertibleValue } from './stored-text-conversion-service'

describe('isConvertibleValue — integer', () => {
  test.each([
    ['42', true],
    ['-7', true],
    ['+7', true],
    ['0', true],
    ['  42  ', true],
    ['2147483647', true],
    ['-2147483648', true],
  ])('accepts %p exactly as int4in does', (value, expected) => {
    expect(isConvertibleValue(value, 'integer')).toBe(expected)
  })

  test.each([
    // `Number('3.9')` is 3.9 and `Number('')` is 0 — the two values a
    // JavaScript-shaped oracle waves through and Postgres refuses.
    ['3.9'],
    [''],
    ['   '],
    ['not a number'],
    ['1e3'],
    ['42abc'],
    ['4 2'],
    // Out of range for int4 — Postgres raises "value out of range", not a
    // syntax error, but it still aborts the boot.
    ['2147483648'],
    ['-2147483649'],
    ['99999999999999999999'],
  ])('refuses %p', (value) => {
    expect(isConvertibleValue(value, 'integer')).toBe(false)
  })

  test('treats NULL as no conversion at all, matching USING', () => {
    expect(isConvertibleValue(null, 'integer')).toBe(true)
    expect(isConvertibleValue(undefined, 'integer')).toBe(true)
  })

  test('judges a value SQLite handed back as a number by its text form', () => {
    // A TEXT-declared SQLite column keeps INTEGER/REAL storage for a value
    // inserted as a number, so the oracle must reach those too.
    expect(isConvertibleValue(42, 'integer')).toBe(true)
    expect(isConvertibleValue(3.9, 'integer')).toBe(false)
  })

  test('refuses a BLOB, which has no Postgres text form', () => {
    expect(isConvertibleValue(new Uint8Array([1, 2, 3]), 'integer')).toBe(false)
  })
})

describe('isConvertibleValue — numeric', () => {
  test.each([
    ['3.9'],
    ['-0.5'],
    ['.5'],
    ['5.'],
    ['1e3'],
    ['1E-3'],
    ['NaN'],
    ['Infinity'],
    ['-inf'],
  ])('accepts %p', (value) => {
    expect(isConvertibleValue(value, 'numeric')).toBe(true)
  })

  test.each([[''], ['not a number'], ['1.2.3'], ['1e'], ['--1']])('refuses %p', (value) => {
    expect(isConvertibleValue(value, 'numeric')).toBe(false)
  })
})

describe('isConvertibleValue — boolean', () => {
  test.each([['true'], ['TRUE'], ['t'], ['fals'], ['yes'], ['n'], ['on'], ['of'], ['1'], ['0']])(
    'accepts %p, as parse_bool_with_len does',
    (value) => {
      expect(isConvertibleValue(value, 'boolean')).toBe(true)
    }
  )

  test('refuses the ambiguous single `o`, which is neither on nor off', () => {
    expect(isConvertibleValue('o', 'boolean')).toBe(false)
  })

  test.each([[''], ['2'], ['maybe']])('refuses %p', (value) => {
    expect(isConvertibleValue(value, 'boolean')).toBe(false)
  })
})
