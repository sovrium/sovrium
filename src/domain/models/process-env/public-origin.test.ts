/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPublicOriginEnv, resolvePublicOriginHost } from './public-origin'

describe('isPublicOriginEnv', () => {
  test('an empty environment is the loopback development default', () => {
    expect(isPublicOriginEnv({})).toBe(false)
    expect(resolvePublicOriginHost({})).toBe('localhost')
  })

  test('a public BASE_URL is public whatever the bind', () => {
    expect(isPublicOriginEnv({ BASE_URL: 'https://app.example.com' })).toBe(true)
    expect(
      isPublicOriginEnv({ BASE_URL: 'https://app.example.com', SOVRIUM_BIND_HOST: '127.0.0.1' })
    ).toBe(true)
  })

  test('a loopback BASE_URL is not public', () => {
    expect(isPublicOriginEnv({ BASE_URL: 'http://localhost:3000' })).toBe(false)
  })

  test('without BASE_URL the bind decides, and the wildcard bind is public', () => {
    expect(isPublicOriginEnv({ SOVRIUM_BIND_HOST: '0.0.0.0' })).toBe(true)
    expect(isPublicOriginEnv({ SOVRIUM_BIND_HOST: '::1' })).toBe(false)
  })

  test('HOSTNAME is not read as the bind', () => {
    expect(isPublicOriginEnv({ HOSTNAME: 'app.internal' })).toBe(false)
    expect(isPublicOriginEnv({ HOSTNAME: '0.0.0.0' })).toBe(false)
  })

  test('a BASE_URL that is not a URL falls back to the bind', () => {
    expect(isPublicOriginEnv({ BASE_URL: 'not a url' })).toBe(false)
  })
})
