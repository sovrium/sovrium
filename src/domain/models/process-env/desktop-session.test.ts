/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isDesktopSessionArmed, literalLoopbackOrigin } from './desktop-session'

const DESKTOP = { SOVRIUM_INSTALL_METHOD: 'desktop', SOVRIUM_BIND_HOST: '127.0.0.1' } as const

describe('isDesktopSessionArmed', () => {
  test('is armed under the desktop marker on a loopback bind', () => {
    expect(isDesktopSessionArmed(DESKTOP)).toBe(true)
  })

  test('is armed under the marker with no bind declared (loopback by default)', () => {
    expect(isDesktopSessionArmed({ SOVRIUM_INSTALL_METHOD: 'desktop' })).toBe(true)
  })

  test('is not armed without the desktop marker', () => {
    expect(isDesktopSessionArmed({ SOVRIUM_BIND_HOST: '127.0.0.1' })).toBe(false)
    expect(isDesktopSessionArmed({ SOVRIUM_INSTALL_METHOD: 'binary' })).toBe(false)
  })

  test('is not armed with a BASE_URL, loopback or public', () => {
    expect(isDesktopSessionArmed({ ...DESKTOP, BASE_URL: 'https://crm.example.com' })).toBe(false)
    expect(isDesktopSessionArmed({ ...DESKTOP, BASE_URL: 'http://127.0.0.1:3000' })).toBe(false)
  })

  test('an empty BASE_URL declares nothing', () => {
    expect(isDesktopSessionArmed({ ...DESKTOP, BASE_URL: '' })).toBe(true)
  })

  test('is not armed behind a declared proxy', () => {
    expect(isDesktopSessionArmed({ ...DESKTOP, TRUSTED_PROXY_HOPS: '1' })).toBe(false)
  })

  test('is not armed on a Unix socket', () => {
    expect(isDesktopSessionArmed({ ...DESKTOP, SOVRIUM_LISTEN_UNIX: '/tmp/app.sock' })).toBe(false)
  })

  test('is not armed when the server actually listens off loopback or on a socket', () => {
    expect(isDesktopSessionArmed(DESKTOP, { bindHost: '0.0.0.0', listenUnix: undefined })).toBe(
      false
    )
    expect(isDesktopSessionArmed(DESKTOP, { bindHost: '192.168.1.4', listenUnix: undefined })).toBe(
      false
    )
    expect(isDesktopSessionArmed(DESKTOP, { listenUnix: '/tmp/app.sock' })).toBe(false)
  })

  test('is armed when the server listens on 127.0.0.1', () => {
    expect(isDesktopSessionArmed(DESKTOP, { bindHost: '127.0.0.1', listenUnix: undefined })).toBe(
      true
    )
  })
})

describe('literalLoopbackOrigin', () => {
  test('keeps an IPv4 loopback bind as it is', () => {
    expect(literalLoopbackOrigin('http://127.0.0.1:51234')).toBe('http://127.0.0.1:51234')
  })

  test('brackets an IPv6 loopback bind, given bracketed or not', () => {
    expect(literalLoopbackOrigin('http://::1:51234')).toBe('http://[::1]:51234')
    expect(literalLoopbackOrigin('http://[::1]:51234')).toBe('http://[::1]:51234')
  })

  test('answers nothing for the name localhost, another host, or no origin', () => {
    expect(literalLoopbackOrigin('http://localhost:51234')).toBeUndefined()
    expect(literalLoopbackOrigin('http://0.0.0.0:51234')).toBeUndefined()
    expect(literalLoopbackOrigin('http://192.168.1.4:51234')).toBeUndefined()
    expect(literalLoopbackOrigin('https://127.0.0.1:51234')).toBeUndefined()
    expect(literalLoopbackOrigin(undefined)).toBeUndefined()
  })
})
