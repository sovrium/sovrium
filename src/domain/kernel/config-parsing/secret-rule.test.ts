/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { breaksSecretRule, SECRET_MIN_LENGTH, secretRefusal } from './secret-rule'

const LONG = 'a'.repeat(SECRET_MIN_LENGTH)

describe('secretRefusal', () => {
  test('an unset value is not refused', () => {
    expect(secretRefusal('SOME_TOKEN', undefined)).toBeUndefined()
  })

  test('a value of 32 characters passes; 31 is refused with the length sentence', () => {
    expect(secretRefusal('SOME_TOKEN', LONG)).toBeUndefined()
    expect(secretRefusal('SOME_TOKEN', LONG.slice(1))).toBe(
      'SOME_TOKEN must be at least 32 characters'
    )
  })

  test('whitespace is refused only when asked, with its own sentence', () => {
    const spaced = `${LONG} x`
    expect(secretRefusal('SOME_TOKEN', spaced)).toBeUndefined()
    expect(secretRefusal('SOME_TOKEN', spaced, { refuseWhitespace: true })).toBe(
      'SOME_TOKEN must be at least 32 characters, with no spaces'
    )
    expect(secretRefusal('SOME_TOKEN', 'short', { refuseWhitespace: true })).toBe(
      'SOME_TOKEN must be at least 32 characters, with no spaces'
    )
  })

  test('the refusal never carries the value', () => {
    const value = 'books-scrape-2026'
    expect(secretRefusal('SOME_TOKEN', value)).not.toContain(value)
  })
})

describe('breaksSecretRule', () => {
  test('length always, whitespace on request', () => {
    expect(breaksSecretRule(LONG)).toBe(false)
    expect(breaksSecretRule('')).toBe(true)
    expect(breaksSecretRule(`${LONG}\t`)).toBe(false)
    expect(breaksSecretRule(`${LONG}\t`, { refuseWhitespace: true })).toBe(true)
  })
})
