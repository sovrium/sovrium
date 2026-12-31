/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  authorizeResumePath,
  authorizeResumePathOf,
  carriesAuthorizeRequest,
  takeMailedRequest,
  withAuthorizeRequestSpread,
  withMailedRequest,
} from './authorize-resume-service'

const NOW = 1_800_000_000_000

const signed = (extra: Record<string, string> = {}): Record<string, string> => ({
  response_type: 'code',
  client_id: 'client-1',
  redirect_uri: 'http://localhost:33418/callback',
  state: 'abc',
  exp: String(NOW / 1000 + 600),
  ba_iat: String(NOW),
  ba_param: 'client_id',
  sig: 'signature',
  ...extra,
})

describe('carriesAuthorizeRequest', () => {
  test('needs a signature and a client', () => {
    expect(carriesAuthorizeRequest(signed())).toBe(true)
    expect(carriesAuthorizeRequest({ client_id: 'client-1' })).toBe(false)
    expect(carriesAuthorizeRequest({ sig: 'x' })).toBe(false)
    expect(carriesAuthorizeRequest(undefined)).toBe(false)
  })
})

describe('authorizeResumePath', () => {
  test('continues a signed request at the authorize endpoint, signature parameters dropped', () => {
    const path = authorizeResumePath(signed(), NOW)
    expect(path?.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
    const query = new URLSearchParams(path?.split('?')[1])
    expect(query.get('client_id')).toBe('client-1')
    expect(query.get('state')).toBe('abc')
    for (const dropped of ['sig', 'exp', 'ba_iat', 'ba_param', 'ba_pl']) {
      expect(query.has(dropped)).toBe(false)
    }
  })

  test('continues nothing past the request lifetime', () => {
    expect(authorizeResumePath(signed({ exp: String(NOW / 1000 - 1) }), NOW)).toBeUndefined()
    expect(authorizeResumePath(signed({ exp: 'never' }), NOW)).toBeUndefined()
  })

  test('continues nothing when the request asks the reader to sign in again', () => {
    expect(authorizeResumePath(signed({ prompt: 'login' }), NOW)).toBeUndefined()
    expect(authorizeResumePath(signed({ prompt: 'consent login' }), NOW)).toBeUndefined()
    expect(authorizeResumePath(signed({ prompt: 'consent' }), NOW)).toBeDefined()
  })

  test('continues nothing the authorize endpoint would send back to this page', () => {
    // No sign-up page is set, so `create` lands here again; the endpoint trims each value.
    expect(authorizeResumePath(signed({ prompt: 'create' }), NOW)).toBeUndefined()
    expect(authorizeResumePath(signed({ prompt: 'login\t' }), NOW)).toBeUndefined()
    // A session older than `max_age` is sent here again, and this page cannot tell its age.
    expect(authorizeResumePath(signed({ max_age: '60' }), NOW)).toBeUndefined()
    expect(authorizeResumePath(signed({ prompt: 'select_account consent' }), NOW)).toBeDefined()
  })

  test('continues nothing without a signed request', () => {
    expect(authorizeResumePath({ redirect: '/deep' }, NOW)).toBeUndefined()
    expect(authorizeResumePath(undefined, NOW)).toBeUndefined()
  })

  test('always names this app, whatever the query holds', () => {
    const path = authorizeResumePath(signed({ redirect_uri: 'https://evil.example/' }), NOW)
    expect(path?.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
  })
})

describe('the mailed way back', () => {
  const request = 'client_id=client-1&state=a%26b&sig=x&ba_param=client_id&ba_param=state'

  test('carries the signed request as one value and gives it back whole', () => {
    const wayBack = withMailedRequest('/welcome?tab=1', request)
    expect(wayBack.startsWith('/welcome?tab=1&oauth_query=')).toBe(true)
    expect(takeMailedRequest(wayBack, 'http://localhost:3000')).toEqual({
      request,
      path: '/welcome?tab=1',
    })
  })

  test('leaves a way back without a request as it is', () => {
    expect(withMailedRequest('/welcome', undefined)).toBe('/welcome')
    expect(takeMailedRequest('/welcome', 'http://localhost:3000')).toEqual({
      request: undefined,
      path: '/welcome',
    })
  })

  test('reads an absolute address on this app as a path, and keeps another site’s as it is', () => {
    const own = takeMailedRequest(
      `http://localhost:3000${withMailedRequest('/w', request)}`,
      'http://localhost:3000'
    )
    expect(own.path).toBe('/w')
    expect(takeMailedRequest('https://evil.example/x', 'http://localhost:3000').path).toBe(
      'https://evil.example/x'
    )
  })

  test('carries the request ahead of a fragment, and gives the fragment back', () => {
    const wayBack = withMailedRequest('/docs?tab=1#setup', request)
    expect(new URL(wayBack, 'http://localhost:3000').searchParams.get('oauth_query')).toBe(request)
    expect(takeMailedRequest(wayBack, 'http://localhost:3000')).toEqual({
      request,
      path: '/docs?tab=1#setup',
    })
  })

  test('leaves a way back without a request exactly as written, fragment and query spelling included', () => {
    const written = '/search?q=a%20b&flag#results'
    expect(takeMailedRequest(written, 'http://localhost:3000').path).toBe(written)
  })

  test('spreads the request into the sign-in page address, as the authorize endpoint puts it there', () => {
    const page = withAuthorizeRequestSpread('/account/sign-in', request)
    const query = new URLSearchParams(page.split('?')[1])
    expect(page.startsWith('/account/sign-in?')).toBe(true)
    expect(query.get('state')).toBe('a&b')
    expect(query.getAll('ba_param')).toEqual(['client_id', 'state'])
  })
})

const signedQuery = (extra: Record<string, string> = {}): string =>
  new URLSearchParams(signed(extra)).toString()

describe('authorizeResumePathOf', () => {
  test('continues a request at the authorize endpoint, repeated parameters kept', () => {
    const path = authorizeResumePathOf(`${signedQuery()}&resource=a&resource=b`, NOW)
    const kept = new URLSearchParams(path?.split('?')[1])
    expect(path?.startsWith('/api/auth/oauth2/authorize?')).toBe(true)
    expect(kept.getAll('resource')).toEqual(['a', 'b'])
    expect(kept.has('sig')).toBe(false)
  })

  test('continues nothing expired, asking to sign in again, or unsigned', () => {
    expect(authorizeResumePathOf(signedQuery({ exp: String(NOW / 1000 - 1) }), NOW)).toBeUndefined()
    expect(authorizeResumePathOf(signedQuery({ prompt: 'login' }), NOW)).toBeUndefined()
    expect(authorizeResumePathOf('client_id=client-1', NOW)).toBeUndefined()
  })
})
