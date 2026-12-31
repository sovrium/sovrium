/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseOptionalCap, parseOptionalPositive } from './query-cap-parsers'

describe('parseOptionalCap', () => {
  test('reads a non-negative integer, zero included', () => {
    expect(parseOptionalCap('3')).toBe(3)
    expect(parseOptionalCap('0')).toBe(0)
  })

  test('reads an absent or empty value as no cap', () => {
    expect(parseOptionalCap(undefined)).toBeUndefined()
    expect(parseOptionalCap('')).toBeUndefined()
    expect(parseOptionalCap('  ')).toBeUndefined()
  })

  test('ignores a value that is not a non-negative integer rather than answering NaN', () => {
    expect(parseOptionalCap('abc')).toBeUndefined()
    expect(parseOptionalCap('-1')).toBeUndefined()
    expect(parseOptionalCap('1.5')).toBeUndefined()
  })
})

describe('parseOptionalPositive', () => {
  test('reads a positive integer', () => {
    expect(parseOptionalPositive('2')).toBe(2)
  })

  test('floors at one: zero is a typo, not a page', () => {
    expect(parseOptionalPositive('0')).toBeUndefined()
  })

  test('reads an absent, empty or malformed value as absent', () => {
    expect(parseOptionalPositive(undefined)).toBeUndefined()
    expect(parseOptionalPositive('')).toBeUndefined()
    expect(parseOptionalPositive('x')).toBeUndefined()
  })
})
