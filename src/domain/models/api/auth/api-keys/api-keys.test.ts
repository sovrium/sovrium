/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { apiKeyScopeAnswerSchema, apiKeyScopeSchema, revokedApiKeySchema } from './api-keys'

describe('API key scope and dead-key trace wire contracts', () => {
  const decodeScope = decodeOrThrow(apiKeyScopeSchema)

  test('a scope may name its access and its surfaces, or nothing at all', () => {
    expect(decodeScope({ access: 'read', surfaces: ['mcp'] })).toEqual({
      access: 'read',
      surfaces: ['mcp'],
    })
    expect(decodeScope({})).toEqual({})
  })

  test('an unknown access level, no surface, an unknown or repeated surface are refused', () => {
    expect(() => decodeScope({ access: 'admin' })).toThrow()
    expect(() => decodeScope({ surfaces: [] })).toThrow()
    expect(() => decodeScope({ surfaces: ['web'] })).toThrow()
    expect(() => decodeScope({ surfaces: ['api', 'api'] })).toThrow()
  })

  test('the answered scope writes every member out', () => {
    const decode = decodeOrThrow(apiKeyScopeAnswerSchema)
    expect(decode({ access: 'full', surfaces: ['api', 'mcp'] })).toEqual({
      access: 'full',
      surfaces: ['api', 'mcp'],
    })
    expect(() => decode({ surfaces: ['api'] })).toThrow()
  })

  test('a revoked key entry carries its trace and a whole, non-negative count', () => {
    const decode = decodeOrThrow(revokedApiKeySchema)
    const entry = {
      id: 'key_1',
      name: 'Claude Desktop',
      start: 'sk_ab',
      reason: 'revoked' as const,
      revokedAt: '2026-11-29T09:00:00.000Z',
      refusedCount: 2,
      lastRefusedAt: '2026-11-29T09:05:00.000Z',
    }
    expect(decode(entry)).toEqual(entry)
    expect(decode({ ...entry, lastRefusedAt: null, refusedCount: 0 }).refusedCount).toBe(0)
    expect(() => decode({ ...entry, reason: 'banned' })).toThrow()
    expect(() => decode({ ...entry, refusedCount: -1 })).toThrow()
    expect(() => decode({ ...entry, refusedCount: 1.5 })).toThrow()
  })
})
