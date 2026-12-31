/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  EMBEDDED_BUNDLE_PUBLISHER_KEYS,
  isLoopbackAddress,
  SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS_VAR,
  resolveBundlePublisherKeys,
} from './bundle-publisher-keys'

const TEST_KEY = 'atelier-kit-test:11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='
const env = { [SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS_VAR]: TEST_KEY }
const testKeys = [
  { keyId: 'atelier-kit-test', publicKey: '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=' },
]

const resolve = (host: string | undefined, privateOutboundOptIn = true) =>
  resolveBundlePublisherKeys({ env, fetchedFromHost: host, privateOutboundOptIn })

describe('resolveBundlePublisherKeys', () => {
  test('replaces the embedded keys for a loopback IP literal under the opt-in', () => {
    expect(resolve('127.0.0.1')).toEqual(testKeys)
    expect(resolve('[::1]')).toEqual(testKeys)
    expect(resolve('127.42.0.9')).toEqual(testKeys)
  })

  test('keeps the embedded keys for a loopback literal without the opt-in', () => {
    expect(resolve('127.0.0.1', false)).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
    expect(resolve('[::1]', false)).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
  })

  test('relaxed is never sufficient: a public or private IP keeps the embedded keys', () => {
    for (const host of ['93.184.216.34', '10.0.0.1', '192.168.1.20', '[2001:db8::1]']) {
      expect(resolve(host)).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
    }
  })

  test('a host name never enables the keyring, localhost included, even relaxed', () => {
    for (const name of ['localhost', 'LOCALHOST', 'localhost.example.com', '127.0.0.1.nip.io']) {
      expect(resolve(name)).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
    }
  })

  test('keeps the embedded keys for a file or a local path', () => {
    expect(resolve(undefined)).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
    expect(resolve('')).toBe(EMBEDDED_BUNDLE_PUBLISHER_KEYS)
  })

  test('throws, naming the variable, on a malformed override it would honour', () => {
    expect(() =>
      resolveBundlePublisherKeys({
        env: { [SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS_VAR]: 'atelier-kit-test' },
        fetchedFromHost: '127.0.0.1',
        privateOutboundOptIn: true,
      })
    ).toThrow(SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS_VAR)
  })
})

describe('isLoopbackAddress', () => {
  test('accepts 127.0.0.0/8, ::1 and mapped loopback, brackets and ports tolerated', () => {
    for (const address of ['127.0.0.1', '127.255.0.1', '::1', '[::1]:41873', '127.0.0.1:41873']) {
      expect(isLoopbackAddress(address)).toBe(true)
    }
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
  })

  test('refuses names, other ranges and malformed addresses', () => {
    for (const address of ['localhost', '128.0.0.1', '127.0.0.256', '127.1', '::2', '0.0.0.0']) {
      expect(isLoopbackAddress(address)).toBe(false)
    }
  })
})
