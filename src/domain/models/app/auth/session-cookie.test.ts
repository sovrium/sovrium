/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AUTH_COOKIE_PREFIX,
  carriesCredentialHeader,
  carriesKeyOrToken,
  carriesOneSessionCookieOnly,
  hasSessionCookie,
  SESSION_COOKIE_NAME,
  withoutAuthCookies,
} from './session-cookie'

describe('SESSION_COOKIE_NAME', () => {
  test('is the Better Auth session token under the pinned prefix', () => {
    expect(AUTH_COOKIE_PREFIX).toBe('better-auth')
    expect(SESSION_COOKIE_NAME).toBe('better-auth.session_token')
  })
})

describe('hasSessionCookie', () => {
  test.each([
    'better-auth.session_token=abc',
    '__Secure-better-auth.session_token=abc',
    '__Host-better-auth.session_token=abc',
    'lang=fr; __Secure-better-auth.session_token=abc',
    'lang=fr;better-auth.session_token=abc; consent=1',
  ])('recognises %p', (header) => {
    expect(hasSessionCookie(header)).toBe(true)
  })

  test.each([
    undefined,
    '',
    'lang=fr; consent=1',
    'sovrium_active_assignment_clients=c1',
    'x-better-auth.session_token=abc',
    'better-auth.session_token_old=abc',
    'better-auth.session_data=abc',
    'lang=better-auth.session_token=abc',
  ])('rejects %p', (header) => {
    expect(hasSessionCookie(header)).toBe(false)
  })
})

const headersOf =
  (headers: Readonly<Record<string, string | undefined>>) =>
  (name: string): string | undefined =>
    headers[name]

describe('carriesCredentialHeader', () => {
  test.each([
    { cookie: 'lang=fr; better-auth.session_token=abc' },
    { authorization: 'Bearer abc' },
    { 'x-api-key': 'key_abc' },
  ])('recognises a request carrying %p', (headers) => {
    expect(carriesCredentialHeader(headersOf(headers))).toBe(true)
  })

  test.each([
    {},
    { cookie: 'lang=fr; consent=1' },
    { cookie: 'my-better-auth.session_token=abc' },
    { authorization: '' },
    { 'x-api-key': '' },
  ])('answers false for a request carrying only %p', (headers) => {
    expect(carriesCredentialHeader(headersOf(headers))).toBe(false)
  })
})

describe('withoutAuthCookies', () => {
  test('drops every auth cookie under any prefix and keeps the others', () => {
    expect(
      withoutAuthCookies(
        'lang=fr; better-auth.session_token=a; __Secure-better-auth.session_data.0=b; consent=yes'
      )
    ).toBe('lang=fr; consent=yes')
  })

  test('answers undefined when nothing is left', () => {
    expect(withoutAuthCookies('__Host-better-auth.session_token=a')).toBeUndefined()
    expect(withoutAuthCookies(undefined)).toBeUndefined()
  })

  test('keeps a cookie whose name only contains the prefix', () => {
    expect(withoutAuthCookies('my-better-auth.session_token=a')).toBe(
      'my-better-auth.session_token=a'
    )
  })
})

describe('carriesOneSessionCookieOnly', () => {
  test.each([
    { cookie: 'better-auth.session_token=abc' },
    { cookie: 'lang=fr; __Secure-better-auth.session_token=abc; consent=1' },
    { cookie: 'better-auth.session_token=abc; better-auth.session_data=xyz' },
  ])('recognises a browser carried by one session cookie: %p', (headers) => {
    expect(carriesOneSessionCookieOnly(headersOf(headers))).toBe(true)
  })

  test.each([
    {},
    { cookie: 'lang=fr' },
    { cookie: 'better-auth.session_token=abc; __Secure-better-auth.session_token=def' },
    { cookie: 'better-auth.session_token=abc; better-auth.session_token=def' },
    { cookie: 'better-auth.session_token=abc', authorization: 'Bearer abc' },
    { cookie: 'better-auth.session_token=abc', 'x-api-key': 'key_abc' },
    { 'x-api-key': 'key_abc' },
    { authorization: 'Bearer abc' },
  ])('refuses %p', (headers) => {
    expect(carriesOneSessionCookieOnly(headersOf(headers))).toBe(false)
  })
})

/** A request's headers as the server reads them: names in any case, repeated ones joined. */
const sentHeaders =
  (pairs: readonly (readonly [string, string])[]) =>
  (name: string): string | undefined =>
    new Headers(pairs.map(([key, value]) => [key, value] as [string, string])).get(name) ??
    undefined

describe('carriesKeyOrToken', () => {
  test.each([
    [['X-API-KEY', 'key_abc']],
    [['Authorization', 'Bearer abc']],
    [['authorization', 'abc']],
  ] as const)('recognises %p, whatever the case of its name', (pair) => {
    expect(carriesKeyOrToken(sentHeaders([pair]))).toBe(true)
  })

  test('reads a key sent twice as a key', () => {
    expect(
      carriesKeyOrToken(
        sentHeaders([
          ['x-api-key', 'key_a'],
          ['x-api-key', 'key_b'],
        ])
      )
    ).toBe(true)
  })

  test.each([[[]], [[['authorization', '']]], [[['x-api-key', '']]]] as const)(
    'reads %p as none, as the auth library does',
    (pairs) => {
      expect(carriesKeyOrToken(sentHeaders(pairs))).toBe(false)
    }
  )
})

describe('carriesOneSessionCookieOnly, as a browser request reaches the server', () => {
  test('refuses the session cookie sent in two Cookie headers', () => {
    const header = sentHeaders([
      ['cookie', 'better-auth.session_token=abc'],
      ['cookie', 'better-auth.session_token=def'],
    ])
    expect(carriesOneSessionCookieOnly(header)).toBe(false)
  })

  test('refuses a cookie beside a key or a token named in capitals', () => {
    const cookie = ['Cookie', 'better-auth.session_token=abc'] as const
    expect(carriesOneSessionCookieOnly(sentHeaders([cookie, ['X-Api-Key', 'k']]))).toBe(false)
    expect(carriesOneSessionCookieOnly(sentHeaders([cookie, ['AUTHORIZATION', 'Bearer t']]))).toBe(
      false
    )
  })

  test("does not count a cookie whose name only contains the session cookie's", () => {
    const header = sentHeaders([
      ['cookie', 'x-better-auth.session_token=abc; better-auth.session_token.0=def'],
    ])
    expect(carriesOneSessionCookieOnly(header)).toBe(false)
  })

  test('accepts one session cookie beside an empty Authorization header', () => {
    const header = sentHeaders([
      ['cookie', 'better-auth.session_token=abc'],
      ['authorization', ''],
    ])
    expect(carriesOneSessionCookieOnly(header)).toBe(true)
  })
})
