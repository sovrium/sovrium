/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminEnvelopeSchema } from './admin-envelope'

const validUserActor = {
  id: 'usr_01HK3XTZQYV0123456789ABCD',
  type: 'user' as const,
  role: 'admin' as const,
  email: 'alice@example.com',
}

describe('adminEnvelopeSchema', () => {
  test('accepts a fully-populated envelope with all canonical fields and metadata', () => {
    const input = {
      lastModifiedBy: validUserActor,
      deletedAt: '2026-05-09T10:15:30.000Z',
      metadata: { fileCount: 12, totalBytes: 4096 },
    }
    const result = decodeOrThrow(adminEnvelopeSchema)(input)
    expect(result.lastModifiedBy?.email).toBe('alice@example.com')
    expect(result.deletedAt).toBe('2026-05-09T10:15:30.000Z')
    expect(result.metadata).toEqual({ fileCount: 12, totalBytes: 4096 })
  })

  test('accepts an envelope without optional metadata (omitted slot)', () => {
    const input = {
      lastModifiedBy: null,
      deletedAt: null,
    }
    const result = decodeOrThrow(adminEnvelopeSchema)(input)
    expect(result.lastModifiedBy).toBeNull()
    expect(result.deletedAt).toBeNull()
    expect(result.metadata).toBeUndefined()
  })

  test('accepts a system actor (id: null) as lastModifiedBy', () => {
    const result = decodeOrThrow(adminEnvelopeSchema)({
      lastModifiedBy: { id: null, type: 'system', role: 'system' },
      deletedAt: null,
    })
    expect(result.lastModifiedBy?.id).toBeNull()
    expect(result.lastModifiedBy?.type).toBe('system')
  })

  test('rejects a non-ISO deletedAt', () => {
    expect(() =>
      decodeOrThrow(adminEnvelopeSchema)({
        lastModifiedBy: null,
        deletedAt: 'yesterday',
      })
    ).toThrow()
  })

  test('rejects an actor that fails the inner actor schema', () => {
    expect(() =>
      decodeOrThrow(adminEnvelopeSchema)({
        lastModifiedBy: { ...validUserActor, type: 'service-account' },
        deletedAt: null,
      })
    ).toThrow()
  })
})
