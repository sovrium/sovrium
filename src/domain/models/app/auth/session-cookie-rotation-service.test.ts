/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  clearsSessionCookie,
  forgetTokens,
  isRemembered,
  MAX_REMEMBERED_TOKEN_LENGTH,
  parseSetCookie,
  rememberToken,
  replacesSession,
  sessionTokenIn,
  sessionTokensSet,
  type RememberedTokens,
  type SetCookieEntry,
} from './session-cookie-rotation-service'

const entry = (header: string): SetCookieEntry => {
  const parsed = parseSetCookie(header)
  if (parsed === undefined) throw new Error(`unparsed: ${header}`)
  return parsed
}

describe('parseSetCookie', () => {
  test('reads a set cookie', () => {
    expect(parseSetCookie('better-auth.session_token=abc.sig; Path=/; HttpOnly')).toEqual({
      name: 'better-auth.session_token',
      value: 'abc.sig',
      clears: false,
    })
  })

  test('an empty value or a Max-Age of zero clears', () => {
    expect(entry('better-auth.session_token=; Max-Age=0; Path=/').clears).toBe(true)
    expect(entry('better-auth.session_data=x; Max-Age=0').clears).toBe(true)
    expect(entry('better-auth.session_token=x; Max-Age=600').clears).toBe(false)
  })

  test('a header naming no cookie is not read', () => {
    expect(parseSetCookie('; Path=/')).toBeUndefined()
  })
})

describe('sessionTokenIn', () => {
  test('finds the session token under any security prefix, decoded', () => {
    expect(sessionTokenIn('lang=fr; better-auth.session_token=abc.s%2Fg')).toBe('abc.s/g')
    expect(sessionTokenIn('__Secure-better-auth.session_token=xyz.sig')).toBe('xyz.sig')
  })

  test('ignores other cookies, and a cookie whose name merely contains it', () => {
    expect(sessionTokenIn('lang=fr; my-better-auth.session_token_copy=1')).toBeUndefined()
    expect(sessionTokenIn(undefined)).toBeUndefined()
  })
})

describe('clearsSessionCookie', () => {
  test('a cleared token, cache or remember flag clears the session; another cookie does not', () => {
    expect(clearsSessionCookie(entry('better-auth.session_token=; Max-Age=0'))).toBe(true)
    expect(clearsSessionCookie(entry('__Secure-better-auth.session_data=; Max-Age=0'))).toBe(true)
    expect(clearsSessionCookie(entry('better-auth.dont_remember=; Max-Age=0'))).toBe(true)
    expect(clearsSessionCookie(entry('sovrium_language=; Max-Age=0'))).toBe(false)
    expect(clearsSessionCookie(entry('better-auth.session_token=new.sig'))).toBe(false)
  })
})

describe('replacesSession', () => {
  test('a response setting another token replaces the session', () => {
    expect(replacesSession('old.sig', [entry('better-auth.session_token=new.sig; Path=/')])).toBe(
      true
    )
  })

  test('the same token re-set, a clearing, or no session cookie replaces nothing', () => {
    expect(replacesSession('old.sig', [entry('better-auth.session_token=old.sig')])).toBe(false)
    expect(replacesSession('old.sig', [entry('better-auth.session_token=; Max-Age=0')])).toBe(false)
    expect(replacesSession('old.sig', [entry('better-auth.session_data=x')])).toBe(false)
  })
})

describe('sessionTokensSet', () => {
  test('lists the session tokens a response sets, not the ones it clears', () => {
    expect(
      sessionTokensSet([
        entry('better-auth.session_token=new%2Fsig; Path=/'),
        entry('better-auth.session_token=; Max-Age=0'),
        entry('better-auth.session_data=x'),
      ])
    ).toEqual(['new/sig'])
  })
})

describe('rememberToken', () => {
  const limits = { forMs: 1000, max: 3 }

  test('a value longer than any session token is not remembered', () => {
    const long = 'x'.repeat(MAX_REMEMBERED_TOKEN_LENGTH + 1)
    const remembered = rememberToken(new Map(), long, 0, limits)
    expect(isRemembered(remembered, long, 1)).toBe(false)
    expect(remembered.size).toBe(0)
    expect(isRemembered(rememberToken(new Map(), 'tok.sig', 0, limits), 'tok.sig', 1)).toBe(true)
  })

  test('expired entries are dropped when another is remembered', () => {
    const first = rememberToken(new Map(), 'a', 0, limits)
    const later = rememberToken(first, 'b', 5000, limits)
    expect([...later.keys()]).toEqual(['b'])
  })

  test('past the count limit the oldest is forgotten first', () => {
    const remembered = ['a', 'b', 'c', 'd'].reduce<RememberedTokens>(
      (acc, token, index) => rememberToken(acc, token, index, limits),
      new Map()
    )
    expect([...remembered.keys()]).toEqual(['b', 'c', 'd'])
  })

  test('a token set again is forgotten', () => {
    const remembered = rememberToken(new Map(), 'a', 0, limits)
    expect(isRemembered(forgetTokens(remembered, ['a']), 'a', 1)).toBe(false)
  })
})
