/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import {
  collectInsecureEnvWarning,
  collectPostureWarnings,
  collectProxiedLoopbackWarning,
  collectPublicOriginWarning,
  collectUndeclaredProxyWarning,
  isDevCacheDisabled,
} from './env'

const KEYS = [
  'SOVRIUM_ALLOW_INSECURE',
  'BASE_URL',
  'SOVRIUM_BIND_HOST',
  'TRUSTED_PROXY_HOPS',
  'SOVRIUM_LISTEN_UNIX',
] as const
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]))

/** Set exactly these posture variables, clearing the others. */
const withEnv = (values: Partial<Record<(typeof KEYS)[number], string>>): void => {
  for (const key of KEYS) {
    const value = values[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

afterEach(() => {
  for (const key of KEYS) {
    const value = saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

/** Both posture warnings for `bindHost`, as the banner would list them. */
const warnings = (bindHost: string): readonly string[] =>
  [collectInsecureEnvWarning(bindHost), collectPublicOriginWarning(bindHost)].flatMap((phase) =>
    phase === undefined ? [] : [phase.label]
  )

describe('posture startup warnings: bind x BASE_URL x SOVRIUM_ALLOW_INSECURE', () => {
  test('loopback bind, no BASE_URL, no flag: silent (the local default)', () => {
    withEnv({})
    expect(warnings('localhost')).toEqual([])
    expect(warnings('127.0.0.1')).toEqual([])
  })

  test('loopback bind, no BASE_URL, flag set: still silent', () => {
    withEnv({ SOVRIUM_ALLOW_INSECURE: '1' })
    expect(warnings('127.0.0.1')).toEqual([])
  })

  test('public bind, no BASE_URL: one BASE_URL line naming the bind', () => {
    withEnv({})
    const lines = warnings('0.0.0.0')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('BASE_URL')
    expect(lines[0]).toContain('0.0.0.0')
    expect(lines[0]).not.toContain('SOVRIUM_ALLOW_INSECURE')
  })

  test('public bind, loopback BASE_URL: one BASE_URL line naming the bind and the origin', () => {
    withEnv({ BASE_URL: 'http://localhost:3000' })
    const lines = warnings('0.0.0.0')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('0.0.0.0')
    expect(lines[0]).toContain('http://localhost:3000')
  })

  test('public bind, public BASE_URL, no flag: silent', () => {
    withEnv({ BASE_URL: 'https://app.example.com' })
    expect(warnings('0.0.0.0')).toEqual([])
  })

  test('loopback bind behind a proxy with a public BASE_URL and the flag: the insecure line only', () => {
    withEnv({ BASE_URL: 'https://app.example.com', SOVRIUM_ALLOW_INSECURE: 'true' })
    const lines = warnings('127.0.0.1')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('SOVRIUM_ALLOW_INSECURE')
    expect(lines[0]).not.toContain('BASE_URL')
  })

  test('public bind, no BASE_URL, flag set: one line each, neither naming the other', () => {
    withEnv({ SOVRIUM_ALLOW_INSECURE: '1' })
    const lines = warnings('0.0.0.0')
    expect(lines).toHaveLength(2)
    expect(lines.filter((line) => line.includes('SOVRIUM_ALLOW_INSECURE'))).toHaveLength(1)
    expect(lines.filter((line) => line.includes('BASE_URL'))).toHaveLength(1)
  })

  test('a refused flag value does not count as set', () => {
    withEnv({ BASE_URL: 'https://app.example.com', SOVRIUM_ALLOW_INSECURE: '0' })
    expect(warnings('127.0.0.1')).toEqual([])
  })
})

describe('proxy posture warnings: TRUSTED_PROXY_HOPS x BASE_URL', () => {
  test('a plain loopback boot with no proxy stays silent', () => {
    withEnv({})
    expect(collectPostureWarnings('127.0.0.1')).toEqual([])
  })

  test('a declared proxy before a loopback socket without BASE_URL warns once, naming both', () => {
    withEnv({ TRUSTED_PROXY_HOPS: '1' })
    const phase = collectProxiedLoopbackWarning('127.0.0.1')
    expect(phase?.label).toContain('TRUSTED_PROXY_HOPS')
    expect(phase?.label).toContain('BASE_URL')
    expect(collectPostureWarnings('127.0.0.1')).toHaveLength(1)
  })

  test('a declared proxy with a loopback BASE_URL warns too', () => {
    withEnv({ TRUSTED_PROXY_HOPS: '2', BASE_URL: 'http://localhost:3000' })
    expect(collectProxiedLoopbackWarning('127.0.0.1')).toBeDefined()
  })

  test('a declared proxy with a public BASE_URL is the intended shape: silent', () => {
    withEnv({ TRUSTED_PROXY_HOPS: '1', BASE_URL: 'https://app.example.com' })
    expect(collectPostureWarnings('127.0.0.1')).toEqual([])
  })

  test('a reachable bind leaves the BASE_URL line to the public-origin warning', () => {
    withEnv({ TRUSTED_PROXY_HOPS: '1' })
    expect(collectProxiedLoopbackWarning('0.0.0.0')).toBeUndefined()
  })

  test('an https BASE_URL with no proxy declared warns of one shared rate-limit address', () => {
    withEnv({ BASE_URL: 'https://app.example.com' })
    const phase = collectUndeclaredProxyWarning()
    expect(phase?.label).toContain('TRUSTED_PROXY_HOPS')
    expect(phase?.label).toContain('rate-limit')
    withEnv({ BASE_URL: 'https://app.example.com', TRUSTED_PROXY_HOPS: '0' })
    expect(collectUndeclaredProxyWarning()).toBeDefined()
  })

  test('a Unix socket without BASE_URL warns once, naming the socket and BASE_URL', () => {
    withEnv({ SOVRIUM_LISTEN_UNIX: '/run/sovrium/app.sock' })
    const lines = collectPostureWarnings('localhost').map((phase) => phase.label)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('Unix socket')
    expect(lines[0]).toContain('BASE_URL')
    withEnv({ SOVRIUM_LISTEN_UNIX: '/run/sovrium/app.sock', TRUSTED_PROXY_HOPS: '1' })
    expect(collectPostureWarnings('localhost').map((phase) => phase.label)).toEqual(lines)
  })

  test('a Unix socket with a public BASE_URL is the intended shape: silent', () => {
    withEnv({
      SOVRIUM_LISTEN_UNIX: '/run/sovrium/app.sock',
      TRUSTED_PROXY_HOPS: '1',
      BASE_URL: 'https://app.example.com',
    })
    expect(collectPostureWarnings('localhost')).toEqual([])
  })

  test('the rate-limit line goes away once a proxy is declared, and never fires on http', () => {
    withEnv({ BASE_URL: 'https://app.example.com', TRUSTED_PROXY_HOPS: '1' })
    expect(collectUndeclaredProxyWarning()).toBeUndefined()
    withEnv({ BASE_URL: 'http://app.example.com' })
    expect(collectUndeclaredProxyWarning()).toBeUndefined()
    withEnv({ BASE_URL: 'https://localhost:8443' })
    expect(collectUndeclaredProxyWarning()).toBeUndefined()
  })
})

describe('isDevCacheDisabled: only the explicit opt-in bypasses the render caches', () => {
  const CACHE_KEYS = ['SOVRIUM_DEV_NO_CACHE', 'NODE_ENV'] as const
  const savedCache = Object.fromEntries(CACHE_KEYS.map((key) => [key, process.env[key]]))

  const withCacheEnv = (values: Partial<Record<(typeof CACHE_KEYS)[number], string>>): void => {
    for (const key of CACHE_KEYS) {
      const value = values[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }

  afterEach(() => {
    for (const key of CACHE_KEYS) {
      const value = savedCache[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test('SOVRIUM_DEV_NO_CACHE=1 bypasses the caches', () => {
    withCacheEnv({ SOVRIUM_DEV_NO_CACHE: '1' })
    expect(isDevCacheDisabled()).toBe(true)
  })

  test('NODE_ENV=development alone keeps the caches on', () => {
    withCacheEnv({ NODE_ENV: 'development' })
    expect(isDevCacheDisabled()).toBe(false)
  })

  test('any other flag value keeps the caches on', () => {
    withCacheEnv({ SOVRIUM_DEV_NO_CACHE: 'true', NODE_ENV: 'development' })
    expect(isDevCacheDisabled()).toBe(false)
  })
})
