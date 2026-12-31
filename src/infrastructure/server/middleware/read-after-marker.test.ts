/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  isValidReadAfterMarker,
  issueReadAfterMarker,
  sessionTokenOfCookieHeader,
  sessionTokenOfSetCookies,
} from './read-after-marker'

const SECRET = 'an-app-auth-secret-of-enough-length'

describe('the read-your-writes marker', () => {
  test('is valid within its window and expired after it', () => {
    const marker = issueReadAfterMarker(SECRET, 1000, 10)
    expect(isValidReadAfterMarker(marker, SECRET, 1005)).toBe(true)
    expect(isValidReadAfterMarker(marker, SECRET, 1010)).toBe(false)
  })

  test('holds across processes: any holder of the same secret honours it, no memory involved', () => {
    // Issued "by one web process", checked "by another": the only shared
    // thing is the secret, so the check needs nothing the first one kept.
    const issuedByWebOne = issueReadAfterMarker(SECRET, 2000, 10)
    expect(isValidReadAfterMarker(issuedByWebOne, `${SECRET}`, 2001)).toBe(true)
  })

  test('refuses a marker signed with another secret, altered or malformed', () => {
    const marker = issueReadAfterMarker(SECRET, 1000, 10)
    expect(isValidReadAfterMarker(marker, 'another-secret', 1001)).toBe(false)
    const [, signature] = marker.split('.')
    expect(isValidReadAfterMarker(`999999.${signature ?? ''}`, SECRET, 1001)).toBe(false)
    expect(isValidReadAfterMarker('not-a-marker', SECRET, 1001)).toBe(false)
    expect(isValidReadAfterMarker(undefined, SECRET, 1001)).toBe(false)
  })

  // The marker is signed with a key derived from the
  // auth secret for this purpose alone, never with the auth secret itself.
  test('refuses a marker signed with the raw auth secret', () => {
    const expiry = '1010'
    const rawSignature = createHmac('sha256', SECRET)
      .update(`read-after:${expiry}`)
      .digest('base64url')
    expect(isValidReadAfterMarker(`${expiry}.${rawSignature}`, SECRET, 1001)).toBe(false)
  })

  test('a marker bound to a session is honoured only with that session', () => {
    const marker = issueReadAfterMarker(SECRET, 1000, 10, 'session-of-amara.sig')
    expect(isValidReadAfterMarker(marker, SECRET, 1001, 'session-of-amara.sig')).toBe(true)
    expect(isValidReadAfterMarker(marker, SECRET, 1001, 'session-of-kofi.sig')).toBe(false)
    expect(isValidReadAfterMarker(marker, SECRET, 1001)).toBe(false)
    const unbound = issueReadAfterMarker(SECRET, 1000, 10)
    expect(isValidReadAfterMarker(unbound, SECRET, 1001)).toBe(true)
    expect(isValidReadAfterMarker(unbound, SECRET, 1001, 'session-of-amara.sig')).toBe(false)
  })
})

describe('the session a marker is bound to', () => {
  test('is read from the session cookie under any prefix', () => {
    expect(
      sessionTokenOfCookieHeader('lang=fr; __Secure-better-auth.session_token=abc.def; x=1')
    ).toBe('abc.def')
    expect(sessionTokenOfCookieHeader('better-auth.session_data=zzz')).toBeUndefined()
    expect(sessionTokenOfCookieHeader(undefined)).toBeUndefined()
  })

  test('is the one an answer sets, or none when it clears it', () => {
    expect(
      sessionTokenOfSetCookies([
        'theme=dark; Path=/',
        'better-auth.session_token=new.tok; Path=/; HttpOnly; SameSite=Lax',
      ])
    ).toBe('new.tok')
    expect(sessionTokenOfSetCookies(['better-auth.session_token=; Max-Age=0; Path=/'])).toBe('')
    expect(sessionTokenOfSetCookies(['theme=dark; Path=/'])).toBeUndefined()
  })
})
