/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  BROWSER_SIGNAL_TEST,
  CONSENT_STORAGE_KEY,
  consentRecordIsCurrent,
  requestDeclinesTracking,
  TRACKER_PRIVACY_GUARD,
  trackerConsentHoldReader,
  trackerConsentReader,
} from './privacy-signals-service'

const headers =
  (values: Record<string, string>) =>
  (name: string): string | undefined =>
    values[name]

describe('requestDeclinesTracking', () => {
  test('declines on DNT: 1 and on Sec-GPC: 1, on every app', () => {
    expect(requestDeclinesTracking(headers({ DNT: '1' }))).toBe(true)
    expect(requestDeclinesTracking(headers({ 'Sec-GPC': '1' }))).toBe(true)
    expect(requestDeclinesTracking(headers({ DNT: '1', 'Sec-GPC': '1' }))).toBe(true)
  })

  test('treats any value other than the exact 1 as no signal', () => {
    expect(requestDeclinesTracking(headers({}))).toBe(false)
    expect(requestDeclinesTracking(headers({ 'Sec-GPC': '0' }))).toBe(false)
    expect(requestDeclinesTracking(headers({ 'Sec-GPC': 'true' }))).toBe(false)
    expect(requestDeclinesTracking(headers({ DNT: '0' }))).toBe(false)
  })
})

/** Runs the shared browser test against a stand-in `navigator`. */
const browserDeclines = (navigator: object): unknown =>
  new Function('navigator', `return ${BROWSER_SIGNAL_TEST}`)(navigator)

describe('BROWSER_SIGNAL_TEST', () => {
  test('reads doNotTrack as the string "1" and globalPrivacyControl as the boolean true', () => {
    expect(browserDeclines({ doNotTrack: '1' })).toBe(true)
    expect(browserDeclines({ globalPrivacyControl: true })).toBe(true)
    expect(browserDeclines({ doNotTrack: '0', globalPrivacyControl: false })).toBe(false)
    expect(browserDeclines({ doNotTrack: 1, globalPrivacyControl: 'true' })).toBe(false)
    expect(browserDeclines({})).toBe(false)
  })

  test('carries no setting flag: both signals are honoured unconditionally', () => {
    expect(BROWSER_SIGNAL_TEST).toBe(
      'navigator.doNotTrack==="1"||navigator.globalPrivacyControl===true'
    )
  })
})

describe('TRACKER_PRIVACY_GUARD', () => {
  test('the guard stops on exactly the shared signal expression', () => {
    expect(TRACKER_PRIVACY_GUARD).toBe(`if(${BROWSER_SIGNAL_TEST})return;`)
  })
})

/** Runs the reader snippet against a stand-in storage and returns what `K()` answers. */
const consentAnswer = (getItem: (key: string) => string | null): unknown =>
  new Function('localStorage', `${trackerConsentReader()}return K()`)({ getItem })

/** A stored choice, in the shape the control writes. */
const storedChoice = (analytics: string): string =>
  JSON.stringify({ v: 1, configVersion: 'analytics', at: '2026-10-31', purposes: { analytics } })

describe('trackerConsentReader', () => {
  test('reads the one shared key', () => {
    expect(CONSENT_STORAGE_KEY).toBe('sovrium.consent')
    expect(trackerConsentReader()).toContain('localStorage.getItem("sovrium.consent")')
  })

  test('answers true only for an explicit denied', () => {
    expect(consentAnswer(() => storedChoice('denied'))).toBe(true)
    expect(consentAnswer(() => storedChoice('granted'))).toBe(false)
  })

  test('answers false when nothing is stored, the value is malformed, or storage throws', () => {
    expect(consentAnswer(() => null)).toBe(false)
    expect(consentAnswer(() => '{not json')).toBe(false)
    expect(consentAnswer(() => JSON.stringify({ v: 1 }))).toBe(false)
    expect(
      consentAnswer(() => {
        throw new Error('blocked')
      })
    ).toBe(false)
  })
})

const day = (daysAgo: number): string =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)

describe('trackerConsentHoldReader', () => {
  const hold = { configVersion: 'purposes:analytics', expiresAfterDays: 180 }
  const heldBy = (stored: unknown): boolean => {
    const localStorage = {
      getItem: () => (stored === undefined ? null : JSON.stringify(stored)),
    }
    const window = {}
    // Runs the emitted browser snippet against a stand-in store.
    return new Function('localStorage', 'window', `${trackerConsentHoldReader(hold)}return K()`)(
      localStorage,
      window
    ) as boolean
  }
  const record = (overrides: object) => ({
    v: 1,
    configVersion: hold.configVersion,
    at: day(1),
    purposes: { analytics: 'granted' },
    ...overrides,
  })

  test('sends only on a current grant', () => {
    expect(heldBy(record({}))).toBe(false)
    expect(heldBy(record({ at: day(179) }))).toBe(false)
  })

  test('holds on nothing stored, a refusal, another version or an expired choice', () => {
    expect(heldBy(undefined)).toBe(true)
    expect(heldBy(record({ purposes: { analytics: 'denied' } }))).toBe(true)
    expect(heldBy(record({ configVersion: 'analytics' }))).toBe(true)
    expect(heldBy(record({ at: day(181) }))).toBe(true)
    expect(heldBy(record({ at: 'not a day' }))).toBe(true)
  })

  test('escapes the version it compares against', () => {
    expect(
      consentRecordIsCurrent('c', { configVersion: '</script>', expiresAfterDays: 1 })
    ).not.toContain('</script>')
  })
})
