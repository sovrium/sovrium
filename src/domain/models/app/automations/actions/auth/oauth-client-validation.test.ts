/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isSignInClientLoopbackAddress,
  isSignInClientRow,
  SIGN_IN_CLIENT_SCOPES,
  signInClientRedirectProblem,
} from './oauth-client-validation'

describe('signInClientRedirectProblem', () => {
  test('accepts an absolute https address, and http on a loopback host', () => {
    expect(
      signInClientRedirectProblem('https://crm.cloud.example.com/api/auth/callback/sovrium-cloud')
    ).toBeUndefined()
    expect(signInClientRedirectProblem('http://127.0.0.1:4000/cb')).toBeUndefined()
    expect(signInClientRedirectProblem('http://localhost:4000/cb')).toBeUndefined()
  })

  test('refuses http on a public host, a relative address and a fragment', () => {
    expect(signInClientRedirectProblem('http://crm.cloud.example.com/cb')).toMatch(/https/)
    expect(signInClientRedirectProblem('/api/auth/callback/sovrium-cloud')).toMatch(/absolute/)
    expect(signInClientRedirectProblem('https://crm.cloud.example.com/cb#x')).toMatch(/fragment/)
    expect(signInClientRedirectProblem('https://crm.cloud.example.com/cb#')).toMatch(/fragment/)
  })

  test('refuses credentials in the address, and never echoes the value', () => {
    const problem = signInClientRedirectProblem('https://user:pw@crm.cloud.example.com/cb')
    expect(problem).toMatch(/credentials/)
    expect(problem).not.toContain('pw')
  })

  test('refuses http on a host that only looks like loopback, or a loopback host spelled another way', () => {
    for (const address of [
      'http://localhost.atelier-crm.example/cb',
      'http://app.localhost:4100/cb',
      'http://127.0.0.2:4100/cb',
      'http://127.1:4100/cb',
      'http://0.0.0.0:4100/cb',
      'http://LOCALHOST:4100/cb',
      'http://localhost.:4100/cb',
      'http://[::ffff:127.0.0.1]:4100/cb',
      'http://atelier@localhost:4100/cb',
      'http://localhost:4100@collector.example.net/cb',
    ]) {
      expect(signInClientRedirectProblem(address), address).toBeDefined()
    }
    expect(signInClientRedirectProblem('http://[::1]:4100/cb')).toBeUndefined()
  })

  test('refuses port 0, naming it, on http and https', () => {
    expect(signInClientRedirectProblem('http://localhost:0/cb')).toMatch(/port 0/)
    expect(signInClientRedirectProblem('https://crm.cloud.example.com:0/cb')).toMatch(/port 0/)
    expect(signInClientRedirectProblem('http://localhost:4100/cb')).toBeUndefined()
  })

  test('refuses a control character anywhere in the address as written, before trimming', () => {
    for (const address of [
      'http://localhost:4100/api/\tcb',
      'http://localhost:4100/cb\n',
      '\rhttps://crm.cloud.example.com/cb',
      'https://crm.cloud.example.com/\u0000cb',
      'https://crm.cloud.example.com/cb\u007F',
      'https://crm.cloud.example.com/c\u001Fb',
    ]) {
      expect(signInClientRedirectProblem(address), JSON.stringify(address)).toMatch(
        /control character/
      )
    }
    expect(signInClientRedirectProblem(' https://crm.cloud.example.com/cb ')).toBeUndefined()
  })

  test('refuses a backslash anywhere, naming it', () => {
    expect(signInClientRedirectProblem('http://localhost:4100/\\collector.example.net')).toMatch(
      /backslash/
    )
    expect(signInClientRedirectProblem('https://crm.cloud.example.com/api\\auth/callback')).toMatch(
      /backslash/
    )
  })

  test('the scopes are openid email profile', () => {
    expect([...SIGN_IN_CLIENT_SCOPES].sort()).toEqual(['email', 'openid', 'profile'])
  })
})

describe('isSignInClientLoopbackAddress', () => {
  test('accepts the three loopback hosts on http, written as they parse', () => {
    expect(isSignInClientLoopbackAddress('http://localhost:4100/cb')).toBe(true)
    expect(isSignInClientLoopbackAddress('http://127.0.0.1:4100/cb')).toBe(true)
    expect(isSignInClientLoopbackAddress('http://[::1]:4100/cb')).toBe(true)
    expect(isSignInClientLoopbackAddress('http://localhost/cb?app=crm')).toBe(true)
  })

  test('refuses another scheme, a rewritten spelling, credentials and a fragment', () => {
    for (const address of [
      'https://localhost:4100/cb',
      'HTTP://localhost:4100/cb',
      'http://%6Cocalhost:4100/cb',
      'http://[0:0:0:0:0:0:0:1]:4100/cb',
      'http://localhost:80/cb',
      'http://localhost:/cb',
      'http://127.0.0.1.evil.example/cb',
      'http://localhost@evil.example/cb',
      'http://localhost:4100/cb#x',
      'not an address',
    ]) {
      expect(isSignInClientLoopbackAddress(address), address).toBe(false)
    }
  })

  test('refuses every spelling the URL parser rewrites into a loopback host', () => {
    for (const address of [
      'http://2130706433:4100/cb',
      'http://0177.0.0.1:4100/cb',
      'http://0x7f.0.0.1:4100/cb',
      'http://ｌocalhost:4100/cb',
      'http://local\thost:4100/cb',
      'http://localhost:04100/cb',
      'http://[::1%25eth0]:4100/cb',
      'http://localhost:4100\\@collector.example.net/cb',
      'http://[::1]:4100\\@collector.example.net/cb',
      'http:/localhost:4100/cb',
    ]) {
      expect(isSignInClientLoopbackAddress(address), address).toBe(false)
    }
  })
})

describe('isSignInClientRow', () => {
  const marked = {
    metadata: JSON.stringify({ registeredBy: 'sovrium-automation' }),
    skipConsent: true,
    userId: null,
  }

  test('recognises a client these steps registered, metadata parsed or not', () => {
    expect(isSignInClientRow(marked)).toBe(true)
    expect(isSignInClientRow({ ...marked, metadata: { registeredBy: 'sovrium-automation' } })).toBe(
      true
    )
  })

  test('refuses an unmarked, consenting or owned client', () => {
    expect(isSignInClientRow({ ...marked, metadata: '{}' })).toBe(false)
    expect(isSignInClientRow({ ...marked, metadata: 'not json' })).toBe(false)
    expect(isSignInClientRow({ ...marked, skipConsent: false })).toBe(false)
    expect(isSignInClientRow({ ...marked, userId: 'user-1' })).toBe(false)
    expect(isSignInClientRow({ ...marked, referenceId: 'org-1' })).toBe(false)
  })
})
