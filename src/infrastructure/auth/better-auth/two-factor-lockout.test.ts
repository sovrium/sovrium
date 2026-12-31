/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  activeLockEnd,
  buildTwoFactorLockoutPlugin,
  lockNoticeIdentifier,
  TWO_FACTOR_ACCOUNT_LOCKOUT,
} from './two-factor-lockout'

const NOW = Date.parse('2026-10-29T12:00:00Z')

describe('activeLockEnd', () => {
  test('answers nothing when no lock is recorded', () => {
    expect(activeLockEnd(null, NOW)).toBeUndefined()
    expect(activeLockEnd(undefined, NOW)).toBeUndefined()
  })

  test('answers nothing for a lock that has run out', () => {
    expect(activeLockEnd('2026-10-29T11:59:59Z', NOW)).toBeUndefined()
    expect(activeLockEnd(new Date(NOW), NOW)).toBeUndefined()
  })

  test('answers nothing for a value that names no instant', () => {
    expect(activeLockEnd('not a date', NOW)).toBeUndefined()
  })

  test('answers the end of a lock still ahead, from a Date or a string', () => {
    const end = '2026-10-29T12:15:00.000Z'
    expect(activeLockEnd(end, NOW)?.toISOString()).toBe(end)
    expect(activeLockEnd(new Date(end), NOW)?.toISOString()).toBe(end)
  })
})

describe('the lockout settings', () => {
  test('lock after ten wrong codes for fifteen minutes', () => {
    expect(TWO_FACTOR_ACCOUNT_LOCKOUT).toEqual({
      enabled: true,
      maxFailedAttempts: 10,
      durationSeconds: 900,
    })
  })

  test('record the notice per two-factor row', () => {
    expect(lockNoticeIdentifier('row-1')).toBe('2fa-lock-notice-row-1')
  })
})

describe('buildTwoFactorLockoutPlugin', () => {
  const plugin = buildTwoFactorLockoutPlugin({}, () => Promise.resolve())

  test('serves the unlock route', () => {
    expect(plugin.endpoints.unlockTwoFactor.path).toBe('/two-factor/unlock')
  })

  test('watches every route that checks a second-step code, and no other', () => {
    const [hook] = plugin.hooks.after
    const watched = (path: string) => hook!.matcher({ path })
    expect(watched('/two-factor/verify-totp')).toBe(true)
    expect(watched('/two-factor/verify-otp')).toBe(true)
    expect(watched('/two-factor/verify-backup-code')).toBe(true)
    expect(watched('/two-factor/enable')).toBe(false)
    expect(watched('/sign-in/email')).toBe(false)
  })
})
