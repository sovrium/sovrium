/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { givenPasswordLength, givenSignUpPassword } from './given-sign-up-password'

describe('givenPasswordLength', () => {
  test('clamps the default length into the range, and reads no range as the default', () => {
    expect(givenPasswordLength(undefined)).toBe(72)
    expect(givenPasswordLength({ minPasswordLength: 8, maxPasswordLength: 128 })).toBe(72)
    expect(givenPasswordLength({ minPasswordLength: 8, maxPasswordLength: 8 })).toBe(8)
    expect(givenPasswordLength({ minPasswordLength: 128, maxPasswordLength: 128 })).toBe(128)
  })
})

describe('givenSignUpPassword', () => {
  test('is URL-safe random text of the given length', () => {
    const password = givenSignUpPassword({ minPasswordLength: 100, maxPasswordLength: 128 })
    expect(password).toHaveLength(100)
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/)
  })
})
