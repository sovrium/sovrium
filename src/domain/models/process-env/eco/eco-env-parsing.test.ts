/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the shared `ECO_*` fail-fast parsing helpers.
 *
 * The per-variable tests cover each variable's own vocabulary and its own
 * failure story. These cover the two properties every `ECO_*` parser inherits
 * from the helpers: unset stays default, and a SET-but-unrecognised value
 * throws an error that names the variable, the vocabulary, and the raw input.
 */

import { describe, expect, test } from 'bun:test'
import { parseEcoEnum, parseEcoInteger } from './eco-env-parsing'

describe('parseEcoEnum', () => {
  const ON_OFF = { allowed: ['on', 'off'], fallback: 'on' } as const

  test('an absent, empty, or whitespace-only value resolves to the fallback', () => {
    expect(parseEcoEnum('X', undefined, ON_OFF)).toBe('on')
    expect(parseEcoEnum('X', '', ON_OFF)).toBe('on')
    expect(parseEcoEnum('X', '   ', ON_OFF)).toBe('on')
  })

  test('a recognised value wins, case-insensitively and whitespace-tolerantly', () => {
    expect(parseEcoEnum('X', 'off', ON_OFF)).toBe('off')
    expect(parseEcoEnum('X', 'OFF', ON_OFF)).toBe('off')
    expect(parseEcoEnum('X', '  Off  ', ON_OFF)).toBe('off')
  })

  test('upper case-folding supports the A-G carbon-class vocabulary', () => {
    const classes = ['A', 'B', 'C'] as const
    expect(parseEcoEnum('X', 'b', { allowed: classes, fallback: 'C', caseFold: 'upper' })).toBe('B')
  })

  // The error is the product here: an operator reading it must be able to fix
  // the variable without opening the source. All three facts have to be in it.
  test('the error names the variable, the accepted values, and what was typed', () => {
    expect(() => parseEcoEnum('ECO_THING', 'nope', ON_OFF)).toThrow(
      /Invalid ECO_THING: expected "on" or "off", got "nope"/
    )
  })

  test('a three-value vocabulary renders as a readable list', () => {
    expect(() =>
      parseEcoEnum('ECO_THING', 'nope', { allowed: ['a', 'b', 'c'] as const, fallback: 'a' })
    ).toThrow(/expected "a", "b" or "c"/)
  })
})

describe('parseEcoInteger', () => {
  test('an absent or empty value resolves to undefined so callers decide', () => {
    expect(parseEcoInteger('X', undefined, 0)).toBeUndefined()
    expect(parseEcoInteger('X', '', 0)).toBeUndefined()
    expect(parseEcoInteger('X', '  ', 0)).toBeUndefined()
  })

  test('a whole number parses verbatim, surrounding whitespace ignored', () => {
    expect(parseEcoInteger('X', '30', 0)).toBe(30)
    expect(parseEcoInteger('X', ' 128 ', 0)).toBe(128)
    expect(parseEcoInteger('X', '0', 0)).toBe(0)
  })

  // This is the reason the helper exists rather than calling parseInt directly.
  // parseInt reads a PREFIX and discards the rest, so every one of these would
  // resolve to a plausible-looking number that the operator never typed.
  test('rejects a partial number rather than reading its prefix', () => {
    expect(() => parseEcoInteger('X', '3O', 0)).toThrow(/expected a whole number, got "3O"/)
    expect(() => parseEcoInteger('X', '64MB', 0)).toThrow(/whole number/)
    expect(() => parseEcoInteger('X', '30 days', 0)).toThrow(/whole number/)
    expect(() => parseEcoInteger('X', '1.5', 0)).toThrow(/whole number/)
  })

  test('rejects a non-numeric value entirely', () => {
    expect(() => parseEcoInteger('X', 'O3', 0)).toThrow(/whole number/)
    expect(() => parseEcoInteger('X', 'lots', 0)).toThrow(/whole number/)
  })

  test('enforces the caller-supplied minimum and names it', () => {
    expect(() => parseEcoInteger('ECO_THING', '0', 1)).toThrow(
      /Invalid ECO_THING: expected an integer >= 1, got "0"/
    )
    expect(() => parseEcoInteger('ECO_THING', '-5', 0)).toThrow(/expected an integer >= 0/)
  })
})
