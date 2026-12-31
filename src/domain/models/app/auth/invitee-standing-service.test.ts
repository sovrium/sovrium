/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasAnyWayToSignIn,
  noWayInWithdrawal,
  SIGN_IN_WAYS,
  type SignInWays,
} from './invitee-standing-service'

const NONE: SignInWays = {
  password: false,
  linkedIdentity: false,
  passkey: false,
  confirmedPhone: false,
  confirmedAddress: false,
}

describe('hasAnyWayToSignIn', () => {
  test('an account with no way in is a pending invitee', () => {
    expect(hasAnyWayToSignIn(NONE)).toBe(false)
  })

  test.each(SIGN_IN_WAYS.map((way) => [way]))('%s alone makes the account onboarded', (way) => {
    expect(hasAnyWayToSignIn({ ...NONE, [way]: true })).toBe(true)
  })

  test('every way of the account rows is listed', () => {
    expect([...SIGN_IN_WAYS].map(String).sort()).toEqual(Object.keys(NONE).sort())
  })
})

describe('noWayInWithdrawal', () => {
  test('an account the invitation created is erased', () => {
    expect(noWayInWithdrawal(true)).toBe('erase')
  })

  test('an account that existed before its invitation is left; only the invitation goes', () => {
    expect(noWayInWithdrawal(false)).toBe('leave')
  })

  test('an invitation that does not say is never an erase: the account is banned', () => {
    expect(noWayInWithdrawal(undefined)).toBe('ban')
  })
})
