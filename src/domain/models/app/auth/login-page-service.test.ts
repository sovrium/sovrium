/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_LOGIN_PAGE,
  isAppRelativeLoginPage,
  loginPageOf,
  signInRedirectPath,
} from './login-page-service'

describe('loginPageOf', () => {
  test('defaults to /login when the app names no sign-in page', () => {
    expect(loginPageOf(undefined)).toBe(DEFAULT_LOGIN_PAGE)
    expect(loginPageOf({})).toBe('/login')
  })

  test('returns the configured path', () => {
    expect(loginPageOf({ loginPage: '/account/sign-in' })).toBe('/account/sign-in')
  })

  test('percent-encodes non-ASCII characters so the path fits a Location header', () => {
    expect(loginPageOf({ loginPage: '/fr/connexión' })).toBe('/fr/connexi%C3%B3n')
    expect(loginPageOf({ loginPage: '/登录' })).toBe('/%E7%99%BB%E5%BD%95')
    const page = loginPageOf({ loginPage: '/登录' })
    expect(() => new Headers({ Location: signInRedirectPath(page, '/x') })).not.toThrow()
  })

  test('leaves an already-encoded path as written', () => {
    expect(loginPageOf({ loginPage: '/fr/connexi%C3%B3n' })).toBe('/fr/connexi%C3%B3n')
  })

  test.each([
    'https://evil.example/login',
    '//evil.example/login',
    '/\\evil.example',
    'account/sign-in',
    '/login?next=/admin',
    '/login#x',
    '/log in',
  ])('never returns a value that is not a path on this app (%p)', (loginPage) => {
    expect(isAppRelativeLoginPage(loginPage)).toBe(false)
    expect(loginPageOf({ loginPage })).toBe('/login')
  })
})

describe('signInRedirectPath', () => {
  test('appends the way back as an encoded callbackURL', () => {
    expect(signInRedirectPath('/account/sign-in', '/oauth/consent?a=1&b=2')).toBe(
      '/account/sign-in?callbackURL=%2Foauth%2Fconsent%3Fa%3D1%26b%3D2'
    )
  })
})
