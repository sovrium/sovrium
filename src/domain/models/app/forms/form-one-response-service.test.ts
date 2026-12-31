/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  answeredFormNamesIn,
  answeredMarkerCookieName,
  carriesAnsweredMarker,
  takesOneAnswerPerAccount,
  takesOneAnswerPerBrowser,
} from './form-one-response-service'

describe('takesOneAnswerPerAccount', () => {
  test('only the account strength', () => {
    expect(takesOneAnswerPerAccount({ availability: { oneResponsePer: 'account' } })).toBe(true)
    expect(takesOneAnswerPerAccount({ availability: { oneResponsePer: 'browser' } })).toBe(false)
    expect(takesOneAnswerPerAccount({})).toBe(false)
  })
})

describe('answeredMarkerCookieName', () => {
  test('names the form, and only cookie-safe characters', () => {
    expect(answeredMarkerCookieName('open-day-feedback')).toBe('sovrium_answered_open-day-feedback')
    expect(answeredMarkerCookieName('a b;c')).toBe('sovrium_answered_a_b_c')
  })
})

describe('carriesAnsweredMarker', () => {
  test("reads the form's own marker only", () => {
    const cookies = { 'sovrium_answered_open-day': '1' }
    expect(carriesAnsweredMarker(cookies, 'open-day')).toBe(true)
    expect(carriesAnsweredMarker(cookies, 'other')).toBe(false)
    expect(carriesAnsweredMarker(undefined, 'open-day')).toBe(false)
  })

  test('a marker with any other value counts for nothing', () => {
    expect(carriesAnsweredMarker({ 'sovrium_answered_open-day': 'x' }, 'open-day')).toBe(false)
  })
})

describe('takesOneAnswerPerBrowser', () => {
  test('only the browser setting', () => {
    expect(takesOneAnswerPerBrowser({ availability: { oneResponsePer: 'browser' } })).toBe(true)
    expect(takesOneAnswerPerBrowser({ availability: { oneResponsePer: 'account' } })).toBe(false)
    expect(takesOneAnswerPerBrowser({})).toBe(false)
  })
})

describe('answeredFormNamesIn', () => {
  test('names the browser-limited forms whose marker is present', () => {
    const forms = [
      { name: 'open-day', availability: { oneResponsePer: 'browser' as const } },
      { name: 'pulse', availability: { oneResponsePer: 'account' as const } },
      { name: 'contact' },
    ]
    const cookies = { 'sovrium_answered_open-day': '1', sovrium_answered_pulse: '1' }
    expect([...answeredFormNamesIn(forms, cookies)]).toEqual(['open-day'])
    expect(answeredFormNamesIn(undefined, cookies).size).toBe(0)
  })
})
