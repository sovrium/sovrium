/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { bootstrapClaimResponseSchema } from './bootstrap'

describe('bootstrapClaimResponseSchema', () => {
  test('accepts the body the claim answers, keys in its order', () => {
    const body = { success: true, userId: 'usr_8f2', email: 'admin@acme.example' } as const
    const decoded = decodeOrThrow(bootstrapClaimResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded)).toEqual(['success', 'userId', 'email'])
  })

  test('rejects a body with no user id', () => {
    expect(() =>
      decodeOrThrow(bootstrapClaimResponseSchema)({ success: true, email: 'admin@acme.example' })
    ).toThrow()
  })
})
