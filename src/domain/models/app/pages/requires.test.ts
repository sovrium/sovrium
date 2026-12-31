/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PAGE_CAPABILITIES, PageCapabilitySchema, PageRequiresSchema } from './requires'

describe('PageCapabilitySchema', () => {
  const decode = Schema.decodeUnknownSync(PageCapabilitySchema)

  test('accepts every published capability', () => {
    for (const capability of PAGE_CAPABILITIES) {
      expect(decode(capability)).toBe(capability)
    }
  })

  test('accepts analytics.full, the profile that keeps every event whole', () => {
    expect(decode('analytics.full')).toBe('analytics.full')
    expect(PAGE_CAPABILITIES).toContain('analytics.full')
  })

  test('rejects a capability outside the closed set', () => {
    expect(() => decode('auth.organization')).toThrow()
  })

  test('rejects an arbitrary app key — the set is a vocabulary, not a path expression', () => {
    expect(() => decode('theme')).toThrow()
  })
})

describe('PageRequiresSchema', () => {
  const decode = Schema.decodeUnknownSync(PageRequiresSchema)

  test('accepts one capability', () => {
    expect(decode(['auth.apiKeys'])).toEqual(['auth.apiKeys'])
  })

  test('accepts several — all of them must hold', () => {
    expect(decode(['auth', 'tables'])).toEqual(['auth', 'tables'])
  })

  test('rejects an empty list — a page requiring nothing omits the key', () => {
    expect(() => decode([])).toThrow()
  })

  test('rejects a typo, naming the accepted values', () => {
    expect(() => decode(['api-keys'])).toThrow()
  })
})
