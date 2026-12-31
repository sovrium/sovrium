/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  absoluteLimitOf,
  providerGone,
  durationToMs,
  outsideOneSessionRule,
  sessionEnded,
  sessionLimitsOf,
  sessionReplaced,
  sessionTimedOut,
  ssoProviderOfSession,
  ssoSignInMethod,
} from './session-limits-service'

const MINUTE = 60_000
const NOW = Date.parse('2026-11-11T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE)

describe('durationToMs', () => {
  test('reads minutes, hours and days', () => {
    expect(durationToMs('30m')).toBe(30 * MINUTE)
    expect(durationToMs('12h')).toBe(12 * 60 * MINUTE)
    expect(durationToMs('7d')).toBe(7 * 24 * 60 * MINUTE)
  })

  test('refuses anything else', () => {
    for (const value of [undefined, '', '1.5h', '30 minutes', '0m', 'h']) {
      expect(durationToMs(value)).toBeUndefined()
    }
  })
})

describe('sessionLimitsOf', () => {
  test('is undefined without limits', () => {
    expect(sessionLimitsOf(undefined, undefined)).toBeUndefined()
    expect(sessionLimitsOf({}, undefined)).toBeUndefined()
    expect(sessionLimitsOf({ sessions: {} }, undefined)).toBeUndefined()
    expect(sessionLimitsOf({ sessions: { single: false } }, undefined)).toBeUndefined()
  })

  test('reads every limit set', () => {
    expect(
      sessionLimitsOf(
        { sessions: { idleTimeout: '30m', absoluteTimeout: '12h', single: true } },
        undefined
      )
    ).toEqual({ idleMs: 30 * MINUTE, absoluteMs: 12 * 60 * MINUTE, single: true })
    expect(sessionLimitsOf({ sessions: { single: true } }, undefined)).toEqual({ single: true })
  })
})

describe('sessionTimedOut', () => {
  const idle = { idleMs: 30 * MINUTE, single: false }
  const absolute = { absoluteMs: 12 * 60 * MINUTE, single: false }

  test('ends a session idle past the timeout, keeps one used within it', () => {
    expect(sessionTimedOut(idle, { createdAt: ago(40), updatedAt: ago(31) }, NOW)).toBe(true)
    expect(sessionTimedOut(idle, { createdAt: ago(40), updatedAt: ago(29) }, NOW)).toBe(false)
    expect(sessionTimedOut(idle, { createdAt: ago(40), updatedAt: ago(30) }, NOW)).toBe(true)
  })

  test('ends a session opened past the absolute timeout however recently used', () => {
    expect(sessionTimedOut(absolute, { createdAt: ago(12 * 60 + 1), updatedAt: ago(1) }, NOW)).toBe(
      true
    )
    expect(sessionTimedOut(absolute, { createdAt: ago(11 * 60), updatedAt: ago(1) }, NOW)).toBe(
      false
    )
  })

  test('a timestamp that cannot be read ends the session', () => {
    expect(sessionTimedOut(idle, { createdAt: 'nonsense', updatedAt: 'nonsense' }, NOW)).toBe(true)
  })

  test('only single set never times out', () => {
    expect(
      sessionTimedOut({ single: true }, { createdAt: ago(100_000), updatedAt: ago(100_000) }, NOW)
    ).toBe(false)
  })
})

describe('one session per account', () => {
  const single = { single: true }
  const desk = { id: 'desk', createdAt: ago(60), updatedAt: ago(1) }
  const laptop = { id: 'laptop', createdAt: ago(10), updatedAt: ago(1) }
  const actingAs = { id: 'acting', createdAt: ago(5), updatedAt: ago(1), impersonatedBy: 'admin' }

  test('an older session is replaced by a newer own one', () => {
    expect(sessionReplaced(single, desk, true)).toBe(true)
    expect(sessionReplaced(single, laptop, false)).toBe(false)
  })

  test('an impersonation is never replaced', () => {
    expect(sessionReplaced(single, actingAs, true)).toBe(false)
  })

  test("the desktop app's session is never replaced, a browser session still is", () => {
    const pane = { id: 'pane', createdAt: ago(60), updatedAt: ago(1), signInMethod: 'desktop' }
    expect(sessionReplaced(single, pane, true)).toBe(false)
    expect(sessionReplaced(single, { ...pane, signInMethod: 'passkey' }, true)).toBe(true)
    expect(sessionReplaced(single, { ...pane, signInMethod: null }, true)).toBe(true)
  })

  test('the rule leaves out an impersonation and the desktop session, nothing else', () => {
    expect(outsideOneSessionRule(actingAs)).toBe(true)
    expect(outsideOneSessionRule({ signInMethod: 'desktop' })).toBe(true)
    expect(outsideOneSessionRule({ signInMethod: 'sso:okta', impersonatedBy: null })).toBe(false)
    expect(outsideOneSessionRule({ impersonatedBy: null, signInMethod: null })).toBe(false)
  })

  test('a session has ended by a timeout or by a newer own session, judged as one', () => {
    const limits = { idleMs: 30 * 60_000, single: true }
    expect(sessionEnded(limits, laptop, false, NOW)).toBe(false)
    expect(sessionEnded(limits, desk, true, NOW)).toBe(true)
    expect(sessionEnded(limits, { createdAt: ago(60), updatedAt: ago(40) }, false, NOW)).toBe(true)
  })

  test('nothing is replaced without single', () => {
    expect(sessionReplaced({ single: false }, desk, true)).toBe(false)
  })
})

describe('a session length per identity provider', () => {
  const HOUR = 60 * 60_000
  const entra = {
    createdAt: ago(8 * 60 + 1),
    updatedAt: ago(1),
    signInMethod: ssoSignInMethod('entra-id'),
  }
  const password = { createdAt: ago(8 * 60 + 1), updatedAt: ago(1), signInMethod: null }
  const passkey = { createdAt: ago(8 * 60 + 1), updatedAt: ago(1), signInMethod: 'passkey' }

  test('the session records the provider it was opened through, and only that is read', () => {
    expect(ssoProviderOfSession(entra)).toBe('entra-id')
    expect(ssoProviderOfSession(password)).toBeUndefined()
    expect(ssoProviderOfSession(passkey)).toBeUndefined()
  })

  test('a provider length alone gives the app limits, read by provider id', () => {
    expect(
      sessionLimitsOf({ sso: [{ id: 'entra-id', sessionLength: '8h' }, { id: 'okta' }] }, undefined)
    ).toEqual({ single: false, providerMs: { 'entra-id': 8 * HOUR } })
    expect(sessionLimitsOf({ sso: [{ id: 'okta' }] }, undefined)).toBeUndefined()
  })

  test('the end is the shorter of the provider length and the absolute timeout, from creation', () => {
    const limits = { single: false, absoluteMs: 12 * HOUR, providerMs: { 'entra-id': HOUR } }
    expect(absoluteLimitOf(limits, entra)).toBe(HOUR)
    expect(
      absoluteLimitOf(
        { ...limits, absoluteMs: 4 * HOUR, providerMs: { 'entra-id': 8 * HOUR } },
        entra
      )
    ).toBe(4 * HOUR)
    // A provider without a sessionLength adds nothing
    expect(absoluteLimitOf({ single: false, absoluteMs: 12 * HOUR }, entra)).toBe(12 * HOUR)
    expect(absoluteLimitOf({ single: false, providerMs: { okta: HOUR } }, entra)).toBeUndefined()
  })

  test('it only shortens sessions opened through that provider', () => {
    const limits = { single: false, providerMs: { 'entra-id': 8 * HOUR } }
    expect(sessionTimedOut(limits, entra, NOW)).toBe(true)
    expect(sessionTimedOut(limits, password, NOW)).toBe(false)
    expect(sessionTimedOut(limits, { ...entra, createdAt: ago(8 * 60 - 1) }, NOW)).toBe(false)
  })
})

describe('a session belongs to its provider', () => {
  const entraProvider = {
    id: 'entra-id',
    oidc: { clientId: 'planning', clientSecret: '$env.ENTRA_CLIENT_SECRET' },
  }
  const opened = { createdAt: ago(5), updatedAt: ago(1) }
  const throughEntra = { ...opened, signInMethod: ssoSignInMethod('entra-id') }
  const password = { ...opened, signInMethod: null }

  test('read with the environment, the limits name the providers that are on, and are always given', () => {
    expect(sessionLimitsOf({ sso: [entraProvider] }, { ENTRA_CLIENT_SECRET: 's' })).toEqual({
      single: false,
      ssoProvidersOn: ['entra-id'],
    })
    expect(sessionLimitsOf({ sso: [entraProvider] }, {})).toEqual({
      single: false,
      ssoProvidersOn: [],
    })
    expect(sessionLimitsOf({}, {})).toEqual({ single: false, ssoProvidersOn: [] })
    // Without the environment, nothing is said of the providers
    expect(sessionLimitsOf({ sso: [entraProvider] }, undefined)).toBeUndefined()
  })

  test('a session through a provider that is not on has ended: renamed, removed or off', () => {
    const renamed = sessionLimitsOf(
      { sso: [{ ...entraProvider, id: 'clinic-entra' }] },
      { ENTRA_CLIENT_SECRET: 's' }
    )!
    const removed = sessionLimitsOf({ sso: [] }, {})!
    const off = sessionLimitsOf({ sso: [entraProvider] }, { ENTRA_CLIENT_SECRET: '  ' })!
    for (const limits of [renamed, removed, off]) {
      expect(sessionTimedOut(limits, throughEntra, NOW)).toBe(true)
      expect(sessionTimedOut(limits, password, NOW)).toBe(false)
    }
    const on = sessionLimitsOf({ sso: [entraProvider] }, { ENTRA_CLIENT_SECRET: 's' })!
    expect(sessionTimedOut(on, throughEntra, NOW)).toBe(false)
  })

  test('a session opened at a sign-on end that named no provider has ended', () => {
    expect(
      providerGone({ ssoProvidersOn: ['entra-id'] }, { signInMethod: ssoSignInMethod('') })
    ).toBe(true)
    expect(providerGone({}, { signInMethod: ssoSignInMethod('entra-id') })).toBe(false)
  })
})
