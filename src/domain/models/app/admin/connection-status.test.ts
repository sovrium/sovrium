/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { CONNECTION_EXPIRING_SOON_WINDOW_MS } from '@/domain/models/api/admin/connections/connections'
import {
  deriveConnectionHealth,
  deriveConnectionListStatus,
  deriveTokenStatus,
  needsReconnect,
  deriveConnectionRenewal,
  deriveConnectionRowAction,
  deriveConnectionStatus,
  soonestExpiryMs,
} from './connection-status'

// A fixed reference instant so every branch is deterministic.
const NOW = Date.parse('2026-03-15T12:00:00.000Z')
const DAY_MS = 24 * 60 * 60 * 1000
const iso = (offsetMs: number): string => new Date(NOW + offsetMs).toISOString()

describe('deriveConnectionStatus', () => {
  test('no expiry recorded (null) degrades to active — never expired', () => {
    expect(deriveConnectionStatus(null, NOW)).toBe('active')
  })

  test('no expiry recorded (undefined) degrades to active', () => {
    expect(deriveConnectionStatus(undefined, NOW)).toBe('active')
  })

  test('expiry comfortably in the future is active', () => {
    expect(deriveConnectionStatus(iso(30 * DAY_MS), NOW)).toBe('active')
  })

  test('expiry within the 7-day window is expiring-soon', () => {
    expect(deriveConnectionStatus(iso(3 * DAY_MS), NOW)).toBe('expiring-soon')
  })

  test('expiry exactly at the window edge is still expiring-soon', () => {
    expect(deriveConnectionStatus(iso(CONNECTION_EXPIRING_SOON_WINDOW_MS), NOW)).toBe(
      'expiring-soon'
    )
  })

  test('expiry just beyond the window edge is active', () => {
    expect(deriveConnectionStatus(iso(CONNECTION_EXPIRING_SOON_WINDOW_MS + 1), NOW)).toBe('active')
  })

  test('expiry in the past is expired', () => {
    expect(deriveConnectionStatus(iso(-2 * DAY_MS), NOW)).toBe('expired')
  })

  test('expiry exactly at now is expired', () => {
    expect(deriveConnectionStatus(iso(0), NOW)).toBe('expired')
  })

  test('accepts a Date instance', () => {
    expect(deriveConnectionStatus(new Date(NOW + 30 * DAY_MS), NOW)).toBe('active')
  })

  test('unparseable string degrades to active (read-only badge, never throws)', () => {
    expect(deriveConnectionStatus('not-a-date', NOW)).toBe('active')
  })
})

describe('soonestExpiryMs', () => {
  test('empty list ⇒ null', () => {
    expect(soonestExpiryMs([])).toBeNull()
  })

  test('all-undefined expiries ⇒ null (long-lived tokens)', () => {
    expect(soonestExpiryMs([undefined, undefined])).toBeNull()
  })

  test('picks the minimum defined expiry, ignoring nulls', () => {
    const soon = iso(3 * DAY_MS)
    const far = iso(30 * DAY_MS)
    expect(soonestExpiryMs([far, soon, null])).toBe(Date.parse(soon))
  })

  test('a single defined expiry round-trips to its epoch ms', () => {
    const only = iso(10 * DAY_MS)
    expect(soonestExpiryMs([only])).toBe(Date.parse(only))
  })
})

describe('deriveConnectionRowAction', () => {
  test('a non-oauth2 connection has no connect flow (apiKey / basic / bearer ⇒ none)', () => {
    expect(deriveConnectionRowAction('apiKey', 0, 'active')).toBe('none')
    expect(deriveConnectionRowAction('basic', 1, 'active')).toBe('none')
    expect(deriveConnectionRowAction('bearer', 2, 'expiring-soon')).toBe('none')
  })

  test('an oauth2 connection with no tokens offers connect', () => {
    expect(deriveConnectionRowAction('oauth2', 0, 'active')).toBe('connect')
  })

  test('an oauth2 connection with healthy (active) tokens offers disconnect', () => {
    expect(deriveConnectionRowAction('oauth2', 1, 'active')).toBe('disconnect')
    expect(deriveConnectionRowAction('oauth2', 5, 'active')).toBe('disconnect')
  })

  test('an oauth2 connection with expiring/expired tokens offers reconnect', () => {
    expect(deriveConnectionRowAction('oauth2', 1, 'expiring-soon')).toBe('reconnect')
    expect(deriveConnectionRowAction('oauth2', 2, 'expired')).toBe('reconnect')
  })

  test('a tokenless oauth2 connection prefers connect even with a non-active status', () => {
    // tokenCount 0 short-circuits before the status branch (no tokens to reconnect).
    expect(deriveConnectionRowAction('oauth2', 0, 'expired')).toBe('connect')
  })
})

describe('reconnect-needed', () => {
  const NOW = Date.parse('2026-09-23T12:00:00Z')
  const DAY = 24 * 60 * 60 * 1000
  const inDays = (days: number) => new Date(NOW + days * DAY)

  test('a token with no refresh token within 7 days of its expiry needs a reconnect', () => {
    expect(needsReconnect({ expiresAt: inDays(3), hasRefreshToken: false }, NOW)).toBe(true)
    expect(needsReconnect({ expiresAt: inDays(-1), hasRefreshToken: false }, NOW)).toBe(true)
  })

  test('a refreshable, distant or expiry-less token does not', () => {
    expect(needsReconnect({ expiresAt: inDays(3), hasRefreshToken: true }, NOW)).toBe(false)
    expect(needsReconnect({ expiresAt: inDays(30), hasRefreshToken: false }, NOW)).toBe(false)
    expect(needsReconnect({ expiresAt: undefined, hasRefreshToken: false }, NOW)).toBe(false)
  })

  test('the token status reports it ahead of the usual bands', () => {
    expect(deriveTokenStatus({ expiresAt: inDays(3), hasRefreshToken: false }, NOW)).toBe(
      'reconnect-needed'
    )
    expect(deriveTokenStatus({ expiresAt: inDays(30), hasRefreshToken: false }, NOW)).toBe('active')
  })

  test('a token carrying a refresh token reads active whatever its expiry', () => {
    expect(deriveTokenStatus({ expiresAt: inDays(-1), hasRefreshToken: true }, NOW)).toBe('active')
    expect(deriveTokenStatus({ expiresAt: inDays(3), hasRefreshToken: true }, NOW)).toBe('active')
    expect(deriveTokenStatus({ expiresAt: undefined, hasRefreshToken: true }, NOW)).toBe('active')
  })

  test('a connection needs a reconnect when any of its tokens does', () => {
    const tokens = [
      { expiresAt: inDays(-1), hasRefreshToken: true },
      { expiresAt: inDays(5), hasRefreshToken: false },
    ]
    expect(deriveConnectionHealth(tokens, NOW)).toBe('reconnect-needed')
    expect(deriveConnectionHealth([tokens[0]!], NOW)).toBe('active')
    expect(deriveConnectionHealth([], NOW)).toBe('active')
  })

  test('a renewing token never lowers the connection health below active', () => {
    const tokens = [
      { expiresAt: inDays(-1), hasRefreshToken: true },
      { expiresAt: inDays(2), hasRefreshToken: true },
      { expiresAt: inDays(30), hasRefreshToken: false },
    ]
    expect(deriveConnectionHealth(tokens, NOW)).toBe('active')
  })

  test('a reconnect-needed connection offers reconnect', () => {
    expect(deriveConnectionRowAction('oauth2', 1, 'reconnect-needed')).toBe('reconnect')
  })
})

describe('deriveConnectionListStatus', () => {
  const NOW = Date.UTC(2026, 9, 15)

  test('an oauth2 connection nobody authorized reads not-connected', () => {
    expect(deriveConnectionListStatus('oauth2', [], NOW)).toBe('not-connected')
  })

  test('a static-secret connection with no token stays active', () => {
    expect(deriveConnectionListStatus('apiKey', [], NOW)).toBe('active')
    expect(deriveConnectionListStatus('bearer', [], NOW)).toBe('active')
  })

  test('a static-secret connection whose credential variable is unset reads not-configured', () => {
    expect(deriveConnectionListStatus('bearer', [], NOW, { credentialUnset: true })).toBe(
      'not-configured'
    )
    expect(deriveConnectionListStatus('basic', [], NOW, { credentialUnset: true })).toBe(
      'not-configured'
    )
  })

  test('an oauth2 connection is never not-configured', () => {
    expect(deriveConnectionListStatus('oauth2', [], NOW, { credentialUnset: true })).toBe(
      'not-connected'
    )
  })

  test('an oauth2 connection holding a token reads its token health', () => {
    const past = new Date(NOW - 1000)
    expect(
      deriveConnectionListStatus('oauth2', [{ expiresAt: past, hasRefreshToken: false }], NOW)
    ).toBe('reconnect-needed')
    expect(
      deriveConnectionListStatus('oauth2', [{ expiresAt: past, hasRefreshToken: true }], NOW)
    ).toBe('active')
  })

  test('a clientCredentials connection reads active, before its first call and after its token lapsed', () => {
    const clientCredentials = { clientCredentials: true }
    expect(deriveConnectionListStatus('oauth2', [], NOW, clientCredentials)).toBe('active')
    const past = new Date(NOW - 1000)
    expect(
      deriveConnectionListStatus(
        'oauth2',
        [{ expiresAt: past, hasRefreshToken: false }],
        NOW,
        clientCredentials
      )
    ).toBe('active')
  })
})

describe('clientCredentials row action', () => {
  test('a clientCredentials connection offers no connect, reconnect or disconnect', () => {
    const traits = { clientCredentials: true }
    expect(deriveConnectionRowAction('oauth2', 0, 'active', traits)).toBe('none')
    expect(deriveConnectionRowAction('oauth2', 1, 'active', traits)).toBe('none')
  })
})

describe('deriveConnectionRenewal', () => {
  test('a static-secret connection renews nothing', () => {
    expect(deriveConnectionRenewal('apiKey', [])).toBe('none')
    expect(deriveConnectionRenewal('bearer', [])).toBe('none')
  })

  test('an authorization-code connection with no token renews nothing yet', () => {
    expect(deriveConnectionRenewal('oauth2', [])).toBe('none')
  })

  test('a clientCredentials connection renews automatically, before its first call too', () => {
    expect(deriveConnectionRenewal('oauth2', [], { clientCredentials: true })).toBe('automatic')
    expect(
      deriveConnectionRenewal('oauth2', [{ hasRefreshToken: false }], { clientCredentials: true })
    ).toBe('automatic')
  })

  test('every token carrying a refresh token renews automatically', () => {
    expect(
      deriveConnectionRenewal('oauth2', [{ hasRefreshToken: true }, { hasRefreshToken: true }])
    ).toBe('automatic')
  })

  test('one token without a refresh token makes the renewal manual', () => {
    expect(
      deriveConnectionRenewal('oauth2', [{ hasRefreshToken: true }, { hasRefreshToken: false }])
    ).toBe('manual')
  })
})
