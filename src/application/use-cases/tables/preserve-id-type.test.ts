/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { preserveIdType } from './preserve-id-type'

describe('preserveIdType', () => {
  test('an id of digits is a number', () => {
    expect(preserveIdType('9999')).toBe(9999)
    expect(preserveIdType(42)).toBe(42)
  })

  test('any other id is the string as sent, never a number read off its prefix', () => {
    expect(preserveIdType('12abc')).toBe('12abc')
    expect(preserveIdType('t1')).toBe('t1')
    expect(preserveIdType('not-a-number')).toBe('not-a-number')
    expect(preserveIdType('0042')).toBe('0042')
  })
})
