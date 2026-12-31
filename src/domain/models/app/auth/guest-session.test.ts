/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  GUEST_USER_ID,
  SYSTEM_USER_ID,
  isAuthenticatedSession,
  isGuestAccount,
  isGuestReader,
  isGuestSession,
  isReservedAccountId,
  isSystemSession,
  resolveActorUserId,
} from './guest-session'

describe('GUEST_USER_ID', () => {
  test('is the literal guest sentinel', () => {
    expect(GUEST_USER_ID).toBe('guest')
  })
})

describe('SYSTEM_USER_ID', () => {
  test('is the literal system sentinel', () => {
    expect(SYSTEM_USER_ID).toBe('system')
  })

  test('is distinct from the guest sentinel', () => {
    expect(SYSTEM_USER_ID).not.toBe(GUEST_USER_ID)
  })
})

describe('isSystemSession', () => {
  test('true for the system sentinel', () => {
    expect(isSystemSession(SYSTEM_USER_ID)).toBe(true)
    expect(isSystemSession('system')).toBe(true)
  })

  test('false for the guest sentinel and real users', () => {
    expect(isSystemSession(GUEST_USER_ID)).toBe(false)
    expect(isSystemSession('user_abc123')).toBe(false)
    expect(isSystemSession(undefined)).toBe(false)
  })
})

describe('isGuestSession', () => {
  test('true for the guest sentinel', () => {
    expect(isGuestSession(GUEST_USER_ID)).toBe(true)
    expect(isGuestSession('guest')).toBe(true)
  })

  test('false for a real user id', () => {
    expect(isGuestSession('user_abc123')).toBe(false)
  })

  test('false for undefined', () => {
    expect(isGuestSession(undefined)).toBe(false)
  })

  test('false for empty string', () => {
    expect(isGuestSession('')).toBe(false)
  })
})

describe('isGuestAccount', () => {
  test('true for an account the anonymous sign-in made', () => {
    expect(isGuestAccount({ isAnonymous: true })).toBe(true)
  })

  test('false for any other account, and for none', () => {
    expect(isGuestAccount({ isAnonymous: false })).toBe(false)
    expect(isGuestAccount({})).toBe(false)
    expect(isGuestAccount(null)).toBe(false)
    expect(isGuestAccount(undefined)).toBe(false)
  })
})

describe('isGuestReader', () => {
  test('true for the signed-out visitor and for a guest account', () => {
    expect(isGuestReader({ userId: GUEST_USER_ID })).toBe(true)
    expect(isGuestReader({ userId: 'user_abc123', guestAccount: true })).toBe(true)
  })

  test('false for a person', () => {
    expect(isGuestReader({ userId: 'user_abc123' })).toBe(false)
  })
})

describe('isAuthenticatedSession', () => {
  test('false for the guest sentinel', () => {
    expect(isAuthenticatedSession(GUEST_USER_ID)).toBe(false)
  })

  test('true for a real user id', () => {
    expect(isAuthenticatedSession('user_abc123')).toBe(true)
  })

  test('true for undefined (no session is not a guest session)', () => {
    expect(isAuthenticatedSession(undefined)).toBe(true)
  })

  test('is the strict inverse of isGuestSession', () => {
    const ids = ['guest', 'user_1', '', 'GUEST']
    for (const id of ids) {
      expect(isAuthenticatedSession(id)).toBe(!isGuestSession(id))
    }
  })
})

describe('resolveActorUserId', () => {
  test('passes a real user id through unchanged', () => {
    expect(resolveActorUserId('user_abc123')).toBe('user_abc123')
  })

  test('collapses BOTH sentinels, unlike isAuthenticatedSession', () => {
    expect(resolveActorUserId(GUEST_USER_ID)).toBeUndefined()
    // The system sentinel is "authenticated" by isAuthenticatedSession, yet it
    // is still not a row in auth.user — so an FK-bearing column cannot hold it.
    expect(isAuthenticatedSession(SYSTEM_USER_ID)).toBe(true)
    expect(resolveActorUserId(SYSTEM_USER_ID)).toBeUndefined()
  })

  test('collapses absence and the empty string to undefined, never a blank', () => {
    expect(resolveActorUserId(undefined)).toBeUndefined()
    expect(resolveActorUserId('')).toBeUndefined()
  })

  test('never returns a sentinel or a blank for any input', () => {
    const ids = [undefined, '', 'guest', 'system', 'user_1', 'GUEST', 'systematic']
    for (const id of ids) {
      const resolved = resolveActorUserId(id)
      expect(resolved === undefined || resolved.length > 0).toBe(true)
      expect(resolved).not.toBe(GUEST_USER_ID)
      expect(resolved).not.toBe(SYSTEM_USER_ID)
    }
  })

  test('matches only the exact sentinels, not ids that merely contain them', () => {
    expect(resolveActorUserId('systematic')).toBe('systematic')
    expect(resolveActorUserId('GUEST')).toBe('GUEST')
  })
})

describe('the account ids the engine reserves', () => {
  // The judgement every account-creating road and the start check read.
  test('the engine actor and the signed-out visitor ids are reserved, any other is not', () => {
    expect(isReservedAccountId(SYSTEM_USER_ID)).toBe(true)
    expect(isReservedAccountId(GUEST_USER_ID)).toBe(true)
    expect(isReservedAccountId('reception-desk-7')).toBe(false)
    expect(isReservedAccountId('System')).toBe(false)
  })
})
