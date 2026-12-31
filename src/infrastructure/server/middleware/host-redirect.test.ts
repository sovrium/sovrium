/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { normalizeHostHeader, resolveHostRedirect } from './host-redirect'

const ORIGIN = 'https://canonical.example.com'
const TARGET = '/en/docs'
const HOST = 'docs.example.com'

describe('normalizeHostHeader', () => {
  test('lowercases the host', () => {
    expect(normalizeHostHeader('DOCS.EXAMPLE.COM')).toBe('docs.example.com')
  })

  test('strips a :port suffix', () => {
    expect(normalizeHostHeader('docs.example.com:443')).toBe('docs.example.com')
  })

  test('takes the first entry of a comma-joined X-Forwarded-Host', () => {
    expect(normalizeHostHeader('docs.example.com, proxy.internal')).toBe('docs.example.com')
  })

  test('trims surrounding whitespace', () => {
    expect(normalizeHostHeader('  docs.example.com  ')).toBe('docs.example.com')
  })

  test('returns undefined for an absent header', () => {
    expect(normalizeHostHeader(undefined)).toBeUndefined()
  })

  test('returns undefined for an empty header', () => {
    expect(normalizeHostHeader('')).toBeUndefined()
  })
})

describe('resolveHostRedirect', () => {
  const base = {
    configuredHost: HOST,
    targetPrefix: TARGET,
    resolvedOrigin: ORIGIN,
  } as const

  test('root path redirects to the target prefix with NO trailing slash', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: HOST,
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBe('https://canonical.example.com/en/docs')
  })

  test('deep path is appended directly under the target prefix', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: HOST,
      requestPath: '/getting-started',
      requestSearch: '',
    })
    expect(location).toBe('https://canonical.example.com/en/docs/getting-started')
  })

  test('query string is preserved', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: HOST,
      requestPath: '/getting-started',
      requestSearch: '?utm=x&ref=y',
    })
    expect(location).toBe('https://canonical.example.com/en/docs/getting-started?utm=x&ref=y')
  })

  test('root path preserves a query string (no path segment appended)', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: HOST,
      requestPath: '/',
      requestSearch: '?q=1',
    })
    expect(location).toBe('https://canonical.example.com/en/docs?q=1')
  })

  test('host match is case-insensitive', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: 'DOCS.EXAMPLE.COM',
      requestPath: '/getting-started',
      requestSearch: '',
    })
    expect(location).toBe('https://canonical.example.com/en/docs/getting-started')
  })

  test('host match ignores a :port suffix', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: 'docs.example.com:443',
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBe('https://canonical.example.com/en/docs')
  })

  test('non-matching host returns undefined (fall through to next())', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: 'other.example.com',
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBeUndefined()
  })

  test('absent host returns undefined', () => {
    const location = resolveHostRedirect({
      ...base,
      requestHost: undefined,
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBeUndefined()
  })

  test('unconfigured host env returns undefined (complete no-op)', () => {
    const location = resolveHostRedirect({
      configuredHost: undefined,
      targetPrefix: TARGET,
      resolvedOrigin: ORIGIN,
      requestHost: HOST,
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBeUndefined()
  })

  test('unconfigured target env returns undefined (complete no-op)', () => {
    const location = resolveHostRedirect({
      configuredHost: HOST,
      targetPrefix: undefined,
      resolvedOrigin: ORIGIN,
      requestHost: HOST,
      requestPath: '/',
      requestSearch: '',
    })
    expect(location).toBeUndefined()
  })
})
