/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { issuedCookieTokens } from './set-cookie-tokens'

describe('issuedCookieTokens', () => {
  test('a signed session cookie yields its value, its decoded form and the token before its signature', () => {
    const tokens = issuedCookieTokens([
      '__Secure-better-auth.session_token=Zq8Lr2Vx9Wm4Tn7Pk3Hd.c2lnbmF0dXJl%3D; Path=/; HttpOnly; Secure; SameSite=Lax',
    ])
    expect(tokens).toEqual([
      'Zq8Lr2Vx9Wm4Tn7Pk3Hd.c2lnbmF0dXJl%3D',
      'Zq8Lr2Vx9Wm4Tn7Pk3Hd.c2lnbmF0dXJl=',
      'Zq8Lr2Vx9Wm4Tn7Pk3Hd',
    ])
  })

  test('every cookie of the answer counts, a quoted value unquoted', () => {
    const tokens = issuedCookieTokens([
      'session_data="eyJzZXNzaW9uIjp7fX0"; Path=/',
      'theme_choice=midnight-blue; Path=/',
    ])
    expect(tokens).toContain('eyJzZXNzaW9uIjp7fX0')
    expect(tokens).toContain('midnight-blue')
  })

  test('a flag, an empty value and a header with no value issue no token', () => {
    expect(
      issuedCookieTokens([
        'dont_remember=true; Path=/',
        'session_token=; Max-Age=0',
        'broken-header',
        '=orphan-value',
      ])
    ).toEqual([])
  })

  test('a value that is not valid URL encoding is kept as set', () => {
    expect(issuedCookieTokens(['legacy=abc%zz-token-77; Path=/'])).toEqual(['abc%zz-token-77'])
  })
})
