/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  allowedConnectSources,
  hostOf,
  isAllowedHost,
  isAllowedPage,
  isHostEntryAllowed,
  writtenOutUrl,
} from './browser-host-service'

describe('isAllowedHost', () => {
  test('matches a host on its default port', () => {
    expect(isAllowedHost('https://portal.example.com/a', ['portal.example.com'])).toBe(true)
    expect(isAllowedHost('https://PORTAL.example.com', ['portal.example.com'])).toBe(true)
  })

  test('does not match another port unless the entry names it', () => {
    expect(isAllowedHost('http://127.0.0.1:4000/x', ['127.0.0.1'])).toBe(false)
    expect(isAllowedHost('http://127.0.0.1:4000/x', ['127.0.0.1:4000'])).toBe(true)
    expect(isAllowedHost('http://127.0.0.1:4001/x', ['127.0.0.1:4000'])).toBe(false)
  })

  test('a wildcard matches sub-domains, not the domain itself', () => {
    expect(isAllowedHost('https://a.example.com', ['*.example.com'])).toBe(true)
    expect(isAllowedHost('https://a.b.example.com', ['*.example.com'])).toBe(true)
    expect(isAllowedHost('https://example.com', ['*.example.com'])).toBe(false)
    expect(isAllowedHost('https://badexample.com', ['*.example.com'])).toBe(false)
  })

  test('a URL without a host is on no list', () => {
    expect(isAllowedHost('data:text/html,hi', ['example.com'])).toBe(false)
    expect(isAllowedHost('not a url', ['example.com'])).toBe(false)
  })
})

describe('isAllowedPage: where a page may stand for a run to act on it', () => {
  const hosts = ['portal.example.com']

  test('is an http(s) page of the list, or a blob page one of them made', () => {
    expect(isAllowedPage('https://portal.example.com/orders#new', hosts)).toBe(true)
    expect(isAllowedPage('https://elsewhere.example.org/orders', hosts)).toBe(false)
    expect(isAllowedPage('blob:https://portal.example.com/9f2c', hosts)).toBe(true)
    expect(isAllowedPage('blob:https://elsewhere.example.org/9f2c', hosts)).toBe(false)
    expect(isAllowedPage('blob:null/9f2c', hosts)).toBe(false)
  })

  test('is the blank page a session opens on, and no other scheme', () => {
    expect(isAllowedPage('about:blank', hosts)).toBe(true)
    expect(isAllowedPage('about:blanket', hosts)).toBe(false)
    expect(isAllowedPage('data:text/html,hi', hosts)).toBe(false)
    expect(isAllowedPage('ftp://portal.example.com/', hosts)).toBe(false)
    expect(isAllowedPage('', hosts)).toBe(false)
  })
})

describe('allowedConnectSources', () => {
  test('lists every scheme for every entry', () => {
    expect(allowedConnectSources(['a.test:81', '*.b.test'])).toBe(
      'http://a.test:81 https://a.test:81 ws://a.test:81 wss://a.test:81 http://*.b.test https://*.b.test ws://*.b.test wss://*.b.test'
    )
  })
})

describe('writtenOutUrl and hostOf', () => {
  test('a templated address is checked only when the step runs', () => {
    expect(writtenOutUrl('https://a.test/x')).toBe('https://a.test/x')
    expect(writtenOutUrl('{{trigger.data.url}}')).toBeUndefined()
    expect(writtenOutUrl(42)).toBeUndefined()
  })

  test('an address reading $env is templated: its host is checked once the variable is read', () => {
    expect(writtenOutUrl('$env.PORTAL_BASE_URL/login')).toBeUndefined()
    expect(writtenOutUrl('https://portal.example.com/?r=$env.REGION')).toBeUndefined()
    expect(writtenOutUrl('  $env.BASE')).toBeUndefined()
    // The value is checked against allowedHosts as an address like any other.
    expect(isAllowedHost('https://evil.test/login', ['portal.example.com'])).toBe(false)
    expect(isAllowedHost('https://portal.example.com@evil.test/', ['portal.example.com'])).toBe(
      false
    )
  })

  test('names the host and port', () => {
    expect(hostOf('http://127.0.0.1:81/x')).toBe('127.0.0.1:81')
    expect(hostOf('oops')).toBe('oops')
  })
})

describe('isHostEntryAllowed', () => {
  test('a host is within the same entry, case aside, and not within another host', () => {
    expect(isHostEntryAllowed('Login.example.com', ['login.example.com'])).toBe(true)
    expect(
      isHostEntryAllowed('partner.example.net', ['portal.example.com', 'id.example.com'])
    ).toBe(false)
  })

  test('a wildcard entry of allowedHosts holds its sub-domains and narrower wildcards', () => {
    expect(isHostEntryAllowed('login.example.com', ['*.example.com'])).toBe(true)
    expect(isHostEntryAllowed('*.login.example.com', ['*.example.com'])).toBe(true)
    expect(isHostEntryAllowed('*.example.com', ['*.example.com'])).toBe(true)
    expect(isHostEntryAllowed('example.com', ['*.example.com'])).toBe(false)
  })

  test('a wildcard is never within a single host', () => {
    expect(isHostEntryAllowed('*.example.com', ['login.example.com'])).toBe(false)
  })

  test('the port must be the same', () => {
    expect(isHostEntryAllowed('127.0.0.1:4000', ['127.0.0.1:4000'])).toBe(true)
    expect(isHostEntryAllowed('127.0.0.1:4000', ['127.0.0.1'])).toBe(false)
    expect(isHostEntryAllowed('127.0.0.1', ['127.0.0.1:4000'])).toBe(false)
  })
})
