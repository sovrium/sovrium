/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  IDENTITY_MEMO_CEILING_MS,
  rememberedIdentityStands,
  rememberedIdentityStandsUntil,
  sessionCredentialIn,
  sessionRefreshDue,
} from './identity-memo-service'

const DAY = 86_400_000
const NOW = 1_800_000_000_000
const WINDOW = { expiresInSeconds: 7 * 86_400, updateAgeSeconds: 86_400, refreshes: true }

const remembered = { stamp: 4, sessionId: 's1', userId: 'u1', rememberedAt: NOW - 1000 }
const current = {
  stamp: 4,
  sessionId: 's1',
  userId: 'u1',
  expiresAt: NOW + 7 * DAY - 1000,
  signInMethod: null,
}

describe('rememberedIdentityStands', () => {
  test('stands for the same session, account and stamp, fresh, unexpired and not due for refresh', () => {
    expect(rememberedIdentityStands(remembered, current, WINDOW, NOW)).toBe(true)
  })

  test('falls when the stamp moved', () => {
    expect(rememberedIdentityStands(remembered, { ...current, stamp: 5 }, WINDOW, NOW)).toBe(false)
  })

  test('falls for another session or another account', () => {
    expect(rememberedIdentityStands(remembered, { ...current, sessionId: 's2' }, WINDOW, NOW)).toBe(
      false
    )
    expect(rememberedIdentityStands(remembered, { ...current, userId: 'u2' }, WINDOW, NOW)).toBe(
      false
    )
  })

  test('falls at the memory ceiling, whatever else holds', () => {
    const old = { ...remembered, rememberedAt: NOW - IDENTITY_MEMO_CEILING_MS }
    expect(rememberedIdentityStands(old, current, WINDOW, NOW)).toBe(false)
    const future = { ...remembered, rememberedAt: NOW + 1 }
    expect(rememberedIdentityStands(future, current, WINDOW, NOW)).toBe(false)
  })

  test('falls once the session has expired', () => {
    expect(rememberedIdentityStands(remembered, { ...current, expiresAt: NOW }, WINDOW, NOW)).toBe(
      false
    )
  })

  test('falls when the session is due for the library refresh', () => {
    const due = { ...current, expiresAt: NOW + 6 * DAY }
    expect(rememberedIdentityStands(remembered, due, WINDOW, NOW)).toBe(false)
    // A "don't remember me" session is never refreshed by the library.
    expect(rememberedIdentityStands(remembered, due, { ...WINDOW, refreshes: false }, NOW)).toBe(
      true
    )
  })

  test('falls for a session opened through a single sign-on provider', () => {
    const sso = { ...current, signInMethod: 'sso:okta' }
    expect(rememberedIdentityStands(remembered, sso, WINDOW, NOW)).toBe(false)
    const passkey = { ...current, signInMethod: 'passkey' }
    expect(rememberedIdentityStands(remembered, passkey, WINDOW, NOW)).toBe(true)
  })

  test("falls for the desktop app's session, which the library judges on every read", () => {
    const desktop = { ...current, signInMethod: 'desktop' }
    expect(rememberedIdentityStands(remembered, desktop, WINDOW, NOW)).toBe(false)
    expect(rememberedIdentityStands(remembered, current, WINDOW, NOW)).toBe(true)
  })
})

describe('rememberedIdentityStandsUntil', () => {
  const at = (now: number): boolean => rememberedIdentityStands(remembered, current, WINDOW, now)
  const until = rememberedIdentityStandsUntil(remembered, current, WINDOW)

  test('is the first moment the memory no longer stands while the stamp holds', () => {
    expect(at(until - 1)).toBe(true)
    expect(at(until)).toBe(false)
  })

  test('is the ceiling, the expiry or the refresh, whichever comes first', () => {
    expect(until).toBe(remembered.rememberedAt + IDENTITY_MEMO_CEILING_MS)
    const dueSoon = { expiresAt: NOW + 6 * DAY + 1000 }
    expect(rememberedIdentityStandsUntil(remembered, dueSoon, WINDOW)).toBe(NOW + 1000)
    const noRefresh = { ...WINDOW, refreshes: false }
    const endsSoon = { expiresAt: NOW + 2000 }
    expect(rememberedIdentityStandsUntil(remembered, endsSoon, noRefresh)).toBe(NOW + 2000)
  })
})

describe('sessionRefreshDue', () => {
  test('is due once the session is updateAge old, as the library reads it', () => {
    expect(sessionRefreshDue(NOW + 6 * DAY + 1, WINDOW, NOW)).toBe(false)
    expect(sessionRefreshDue(NOW + 6 * DAY, WINDOW, NOW)).toBe(true)
  })
})

describe('sessionCredentialIn', () => {
  const NAME = 'better-auth.session_token'

  test('reads the one session cookie, URL-decoded, and the token it signs', () => {
    expect(sessionCredentialIn(`a=1; ${NAME}=tok.sig%3D; b=2`, NAME)).toEqual({
      credential: 'tok.sig=',
      token: 'tok',
    })
  })

  test('reads a quoted value as the library does', () => {
    expect(sessionCredentialIn(`${NAME}="tok.sig"`, NAME)?.token).toBe('tok')
  })

  test('refuses a header carrying the cookie twice, or not at all', () => {
    expect(sessionCredentialIn(`${NAME}=a.s; ${NAME}=b.s`, NAME)).toBeUndefined()
    expect(sessionCredentialIn('other=a.s', NAME)).toBeUndefined()
    expect(sessionCredentialIn(undefined, NAME)).toBeUndefined()
  })

  test('refuses a value with no signature or one that does not decode', () => {
    expect(sessionCredentialIn(`${NAME}=nosignature`, NAME)).toBeUndefined()
    expect(sessionCredentialIn(`${NAME}=.sig`, NAME)).toBeUndefined()
    expect(sessionCredentialIn(`${NAME}=tok.%E0%A4%A`, NAME)).toBeUndefined()
  })

  test('reads only the configured name, not a prefixed twin', () => {
    expect(sessionCredentialIn(`__Secure-${NAME}=tok.sig`, NAME)).toBeUndefined()
  })
})
