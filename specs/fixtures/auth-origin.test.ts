/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { browserOriginOf, withBrowserOriginOnAuthPost } from './auth-origin'

const SERVER_URL = 'http://127.0.0.1:41234'
const SERVER = { url: SERVER_URL, origin: 'https://app.example.com' }

describe('browserOriginOf', () => {
  test("is the server address's origin when the boot declares no BASE_URL and is relaxed", () => {
    expect(browserOriginOf(SERVER_URL, undefined)).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, {})).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, { TRUSTED_PROXY_HOPS: '0' })).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: '127.0.0.1', HOSTNAME: '' })).toBe(
      SERVER_URL
    )
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: '[::1]' })).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, { HOSTNAME: 'localhost' })).toBe(SERVER_URL)
  })

  test('is the server address over https when a proxy is declared without BASE_URL', () => {
    expect(browserOriginOf(SERVER_URL, { TRUSTED_PROXY_HOPS: '1' })).toBe('https://127.0.0.1:41234')
    expect(browserOriginOf('http://localhost:41234', { TRUSTED_PROXY_HOPS: '2' })).toBe(
      'https://localhost:41234'
    )
  })

  test('is the server address over https on a bind that is not loopback', () => {
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: '0.0.0.0' })).toBe(
      'https://127.0.0.1:41234'
    )
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: '::', HOSTNAME: 'localhost' })).toBe(
      'https://127.0.0.1:41234'
    )
  })

  test('HOSTNAME is never read as the bind, set or empty SOVRIUM_BIND_HOST alike', () => {
    expect(browserOriginOf(SERVER_URL, { HOSTNAME: '0.0.0.0' })).toBe(SERVER_URL)
    expect(
      browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: '127.0.0.1', HOSTNAME: '0.0.0.0' })
    ).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BIND_HOST: ' ', HOSTNAME: '0.0.0.0' })).toBe(
      SERVER_URL
    )
    expect(
      browserOriginOf(SERVER_URL, { HOSTNAME: '127.0.0.1', SOVRIUM_BIND_HOST: '0.0.0.0' })
    ).toBe('https://127.0.0.1:41234')
  })

  test('the master opt-out keeps the http origin, read by value like the engine', () => {
    for (const flag of ['1', 'true', ' TRUE ']) {
      expect(
        browserOriginOf(SERVER_URL, { SOVRIUM_ALLOW_INSECURE: flag, TRUSTED_PROXY_HOPS: '1' })
      ).toBe(SERVER_URL)
    }
    expect(
      browserOriginOf(SERVER_URL, { SOVRIUM_ALLOW_INSECURE: '', SOVRIUM_BIND_HOST: '0.0.0.0' })
    ).toBe('https://127.0.0.1:41234')
  })

  test('an invalid TRUSTED_PROXY_HOPS reads as no proxy, as at request time', () => {
    for (const hops of ['-1', '11', '1.5', 'one']) {
      expect(browserOriginOf(SERVER_URL, { TRUSTED_PROXY_HOPS: hops })).toBe(SERVER_URL)
    }
  })

  test('a declared BASE_URL keeps its own origin on a strict posture', () => {
    expect(
      browserOriginOf(SERVER_URL, { BASE_URL: 'http://app.example.com', TRUSTED_PROXY_HOPS: '1' })
    ).toBe('http://app.example.com')
  })

  test("is the declared BASE_URL's origin, without its path or trailing slash", () => {
    expect(browserOriginOf(SERVER_URL, { BASE_URL: 'https://app.example.com' })).toBe(
      'https://app.example.com'
    )
    expect(browserOriginOf(SERVER_URL, { BASE_URL: 'https://app.example.com:8443/app/' })).toBe(
      'https://app.example.com:8443'
    )
  })

  test('an empty BASE_URL declares nothing, and one that is not a URL falls back', () => {
    expect(browserOriginOf(SERVER_URL, { BASE_URL: '' })).toBe(SERVER_URL)
    expect(browserOriginOf(SERVER_URL, { BASE_URL: 'not a url' })).toBe(SERVER_URL)
  })

  test('SOVRIUM_BASE_URL is not a declared BASE_URL', () => {
    expect(browserOriginOf(SERVER_URL, { SOVRIUM_BASE_URL: 'https://app.example.com' })).toBe(
      SERVER_URL
    )
  })
})

describe('withBrowserOriginOnAuthPost', () => {
  test("adds the browser's origin to a POST to the server's auth routes", () => {
    expect(
      withBrowserOriginOnAuthPost(`${SERVER_URL}/api/auth/sign-in/email`, { data: {} }, SERVER)
    ).toEqual({ data: {}, headers: { origin: 'https://app.example.com' } })
    expect(
      withBrowserOriginOnAuthPost(`${SERVER_URL}/api/auth/sign-out`, undefined, SERVER)
    ).toEqual({ headers: { origin: 'https://app.example.com' } })
  })

  test("keeps the caller's other headers", () => {
    expect(
      withBrowserOriginOnAuthPost(
        `${SERVER_URL}/api/auth/sign-out`,
        { headers: { 'x-forwarded-for': '198.51.100.7' } },
        SERVER
      )
    ).toEqual({ headers: { origin: 'https://app.example.com', 'x-forwarded-for': '198.51.100.7' } })
  })

  test('keeps an origin the caller names, forged or empty, in any case', () => {
    for (const headers of <ReadonlyArray<Record<string, string>>>[
      { origin: 'https://evil.example.com' },
      { origin: '', referer: '' },
      { Origin: 'https://evil.example.com' },
    ]) {
      const options = { headers }
      expect(withBrowserOriginOnAuthPost(`${SERVER_URL}/api/auth/sign-out`, options, SERVER)).toBe(
        options
      )
    }
  })

  test("leaves every other route, and another server's auth routes, as written", () => {
    const options = { data: {} }
    for (const url of [
      `${SERVER_URL}/api/tables/1/records`,
      `${SERVER_URL}/api/authx`,
      'http://127.0.0.1:50000/api/auth/sign-out',
    ]) {
      expect(withBrowserOriginOnAuthPost(url, options, SERVER)).toBe(options)
    }
  })
})
