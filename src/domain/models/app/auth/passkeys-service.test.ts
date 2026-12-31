/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  PASSKEY_CONFIRMATION_MS,
  PASSKEY_SIGN_IN_METHOD,
  administratorAdmits,
  administratorHeldForPasskey,
  adminPlaneAdmits,
  adminPlaneNeedsPasskey,
  admitsToAdminApi,
  asksForPasskeyAgain,
  consoleAdmits,
  storedSessionNeedsPasskey,
} from './passkeys-service'

const guarded = { auth: { passkeys: { requireForAdmin: true } } }
const ADMIN_ROLES = new Set(['admin'])
const isAdmin = (role: string): boolean => ADMIN_ROLES.has(role)

describe('adminPlaneNeedsPasskey', () => {
  test('holds a session opened without a passkey when the app requires one', () => {
    expect(adminPlaneNeedsPasskey(guarded, null)).toBe(true)
    expect(adminPlaneNeedsPasskey(guarded, undefined)).toBe(true)
    expect(adminPlaneNeedsPasskey(guarded, 'password')).toBe(true)
  })

  test('admits a passkey session', () => {
    expect(adminPlaneNeedsPasskey(guarded, PASSKEY_SIGN_IN_METHOD)).toBe(false)
  })

  test("admits the desktop app's own session, as the session read answered it", () => {
    expect(adminPlaneNeedsPasskey(guarded, 'desktop')).toBe(false)
    expect(adminPlaneAdmits(true, guarded, 'desktop')).toBe(true)
    expect(adminPlaneAdmits(false, guarded, 'desktop')).toBe(false)
    expect(consoleAdmits({ role: 'admin', signInMethod: 'desktop' }, guarded)).toBe(true)
    expect(consoleAdmits({ role: 'member', signInMethod: 'desktop' }, guarded)).toBe(false)
  })
})

describe('storedSessionNeedsPasskey', () => {
  test('lets only a passkey session through when the sign-in method was read off the row', () => {
    expect(storedSessionNeedsPasskey(guarded, PASSKEY_SIGN_IN_METHOD)).toBe(false)
    expect(storedSessionNeedsPasskey(guarded, 'desktop')).toBe(true)
    expect(storedSessionNeedsPasskey(guarded, undefined)).toBe(true)
    expect(storedSessionNeedsPasskey({}, 'desktop')).toBe(false)
  })

  test('requires nothing when the app does not ask for it', () => {
    expect(adminPlaneNeedsPasskey({}, null)).toBe(false)
    expect(adminPlaneNeedsPasskey({ auth: { passkeys: true } }, null)).toBe(false)
    expect(adminPlaneNeedsPasskey({ auth: { passkeys: { rpName: 'Acme' } } }, null)).toBe(false)
  })
})

describe('asksForPasskeyAgain', () => {
  const NOW = Date.parse('2026-06-19T09:00:00.000Z')
  const opened = (signInMethod: string | null, ago: number) => ({
    signInMethod,
    createdAt: new Date(NOW - ago),
  })

  test('counts a passkey for five minutes, to the millisecond', () => {
    expect(PASSKEY_CONFIRMATION_MS).toBe(300_000)
    expect(asksForPasskeyAgain(guarded, opened('passkey', 0), NOW)).toBe(false)
    expect(asksForPasskeyAgain(guarded, opened('passkey', 300_000), NOW)).toBe(false)
    expect(asksForPasskeyAgain(guarded, opened('passkey', 300_001), NOW)).toBe(true)
  })

  test('asks a session that no passkey opened, however recent, and one that is gone', () => {
    expect(asksForPasskeyAgain(guarded, opened(null, 0), NOW)).toBe(true)
    expect(asksForPasskeyAgain(guarded, opened('desktop', 0), NOW)).toBe(true)
    expect(asksForPasskeyAgain(guarded, undefined, NOW)).toBe(true)
  })

  test('asks nothing where administrators need no passkey', () => {
    expect(asksForPasskeyAgain({}, undefined, NOW)).toBe(false)
    expect(asksForPasskeyAgain({ auth: { passkeys: true } }, opened(null, 0), NOW)).toBe(false)
  })
})

describe('admin-plane doors', () => {
  test('admit an admin role with a passkey session when required, and nobody else', () => {
    expect(adminPlaneAdmits(true, guarded, PASSKEY_SIGN_IN_METHOD)).toBe(true)
    expect(adminPlaneAdmits(true, guarded, null)).toBe(false)
    expect(adminPlaneAdmits(false, {}, PASSKEY_SIGN_IN_METHOD)).toBe(false)
  })

  test('the admin API reads the role and the sign-in method off the session envelope', () => {
    const passkeySession = { user: { role: 'admin' }, session: { signInMethod: 'passkey' } }
    expect(admitsToAdminApi(passkeySession, guarded, isAdmin)).toBe(true)
    expect(admitsToAdminApi({ user: { role: 'admin' } }, guarded, isAdmin)).toBe(false)
    expect(admitsToAdminApi({ user: { role: 'member' } }, {}, isAdmin)).toBe(false)
    expect(admitsToAdminApi(null, {}, isAdmin)).toBe(false)
  })
})

describe('administratorAdmits', () => {
  const ranked = { ...guarded, auth: { ...guarded.auth, roles: [{ name: 'director', level: 90 }] } }

  test('asks an administrator for a passkey only where the app requires one', () => {
    expect(administratorAdmits({ role: 'admin' }, {})).toBe(true)
    expect(administratorAdmits({ role: 'admin' }, guarded)).toBe(false)
    expect(administratorAdmits({ role: 'admin', signInMethod: null }, guarded)).toBe(false)
    expect(administratorAdmits({ role: 'admin', signInMethod: 'passkey' }, guarded)).toBe(true)
    expect(administratorAdmits({ role: 'admin', signInMethod: 'desktop' }, guarded)).toBe(true)
  })

  test('holds the role that tops the app to the same rule', () => {
    expect(administratorAdmits({ role: 'director', signInMethod: null }, ranked)).toBe(false)
    expect(administratorAdmits({ role: 'director', signInMethod: 'passkey' }, ranked)).toBe(true)
  })

  test('never admits a role that does not administer, nor an unread one', () => {
    expect(administratorAdmits({ role: 'member', signInMethod: 'passkey' }, guarded)).toBe(false)
    expect(administratorAdmits({ role: 'member' }, {})).toBe(false)
    expect(administratorAdmits({ role: undefined }, {})).toBe(false)
  })
})

describe('administratorHeldForPasskey', () => {
  test('holds a role that opens the console on any session no passkey opened', () => {
    expect(administratorHeldForPasskey({ role: 'admin' }, guarded)).toBe(true)
    expect(administratorHeldForPasskey({ role: 'member,admin' }, guarded)).toBe(true)
    expect(administratorHeldForPasskey({ role: 'admin-viewer' }, guarded)).toBe(true)
    expect(administratorHeldForPasskey({ role: 'admin', signInMethod: 'sso:okta' }, guarded)).toBe(
      true
    )
    expect(administratorHeldForPasskey({ role: 'admin', signInMethod: 'passkey' }, guarded)).toBe(
      false
    )
    expect(administratorHeldForPasskey({ role: 'admin', signInMethod: 'desktop' }, guarded)).toBe(
      false
    )
  })

  test('holds nobody else, and nobody where the app requires no passkey', () => {
    expect(administratorHeldForPasskey({ role: 'member' }, guarded)).toBe(false)
    expect(administratorHeldForPasskey({ role: null }, guarded)).toBe(false)
    expect(administratorHeldForPasskey({ role: 'admin' }, {})).toBe(false)
  })
})

describe('consoleAdmits', () => {
  test('admits an admin-tier role, with a passkey session when required', () => {
    expect(consoleAdmits({ role: 'admin' }, {})).toBe(true)
    expect(consoleAdmits({ role: 'member' }, {})).toBe(false)
    expect(consoleAdmits({ role: 'admin' }, guarded)).toBe(false)
    expect(consoleAdmits({ role: 'admin', signInMethod: 'passkey' }, guarded)).toBe(true)
  })
})
