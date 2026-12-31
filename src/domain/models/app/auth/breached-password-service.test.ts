/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  PASSWORD_BREACHED_SENTENCE,
  PASSWORD_CHECK_UNAVAILABLE_SENTENCE,
  breachRefusalOf,
  rejectsBreachedPasswords,
} from './breached-password-service'

describe('breachRefusalOf', () => {
  test('only a clear verdict lets the password through', () => {
    expect(breachRefusalOf('clear')).toBeUndefined()
    expect(breachRefusalOf('breached')).toEqual({
      code: 'PASSWORD_BREACHED',
      message: PASSWORD_BREACHED_SENTENCE,
    })
    expect(breachRefusalOf('unavailable')).toEqual({
      code: 'PASSWORD_CHECK_UNAVAILABLE',
      message: PASSWORD_CHECK_UNAVAILABLE_SENTENCE,
    })
  })
})

describe('rejectsBreachedPasswords', () => {
  test('reads the email-and-password strategy flag', () => {
    expect(
      rejectsBreachedPasswords({
        strategies: [{ type: 'emailAndPassword', rejectBreachedPasswords: true }],
      })
    ).toBe(true)
    expect(rejectsBreachedPasswords({ strategies: [{ type: 'emailAndPassword' }] })).toBe(false)
    expect(
      rejectsBreachedPasswords({
        strategies: [{ type: 'magicLink', rejectBreachedPasswords: true }],
      })
    ).toBe(false)
    expect(rejectsBreachedPasswords(undefined)).toBe(false)
  })
})
