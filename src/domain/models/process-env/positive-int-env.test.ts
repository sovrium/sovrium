/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parsePositiveIntEnv } from './positive-int-env'

describe('parsePositiveIntEnv', () => {
  test('reads a whole number above zero', () => {
    expect(parsePositiveIntEnv('30000')).toBe(30_000)
    expect(parsePositiveIntEnv(' 10 ')).toBe(10)
  })

  test('is undefined when the value is absent or blank', () => {
    expect(parsePositiveIntEnv(undefined)).toBeUndefined()
    expect(parsePositiveIntEnv('')).toBeUndefined()
    expect(parsePositiveIntEnv('   ')).toBeUndefined()
  })

  test('refuses zero, negatives, fractions and trailing units rather than truncating them', () => {
    expect(parsePositiveIntEnv('0')).toBeUndefined()
    expect(parsePositiveIntEnv('-5')).toBeUndefined()
    expect(parsePositiveIntEnv('1.5')).toBeUndefined()
    expect(parsePositiveIntEnv('30s')).toBeUndefined()
  })

  test('refuses values that would make a limit unbounded', () => {
    expect(parsePositiveIntEnv('Infinity')).toBeUndefined()
    expect(parsePositiveIntEnv('NaN')).toBeUndefined()
    expect(parsePositiveIntEnv('1e400')).toBeUndefined()
    expect(parsePositiveIntEnv('9007199254740993')).toBeUndefined()
  })
})
