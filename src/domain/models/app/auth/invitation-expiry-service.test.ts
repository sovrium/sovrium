/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { invitationLifetime, resolveInvitationExpiryMs } from './invitation-expiry-service'

const HOUR = 60 * 60 * 1000

describe('resolveInvitationExpiryMs', () => {
  test('is three days when the app says nothing, or nothing readable', () => {
    expect(resolveInvitationExpiryMs()).toBe(72 * HOUR)
    expect(resolveInvitationExpiryMs({})).toBe(72 * HOUR)
    expect(resolveInvitationExpiryMs({ invitationTokenExpiry: 'soon' })).toBe(72 * HOUR)
  })

  test('reads a duration, or a number of milliseconds', () => {
    expect(resolveInvitationExpiryMs({ invitationTokenExpiry: '2h' })).toBe(2 * HOUR)
    expect(resolveInvitationExpiryMs({ invitationTokenExpiry: 5000 })).toBe(5000)
  })
})

describe('invitationLifetime', () => {
  test('says days from two days on, and hours under them', () => {
    expect(invitationLifetime(7 * 24 * HOUR)).toEqual({ count: 7, unit: 'day' })
    expect(invitationLifetime(48 * HOUR)).toEqual({ count: 2, unit: 'day' })
    expect(invitationLifetime(36 * HOUR)).toEqual({ count: 36, unit: 'hour' })
    expect(invitationLifetime(HOUR)).toEqual({ count: 1, unit: 'hour' })
  })

  test('says minutes under an hour, and never promises more than there is', () => {
    expect(invitationLifetime(HOUR / 2)).toEqual({ count: 30, unit: 'minute' })
    expect(invitationLifetime(5000)).toEqual({ count: 1, unit: 'minute' })
    expect(invitationLifetime(71 * HOUR)).toEqual({ count: 2, unit: 'day' })
  })
})
