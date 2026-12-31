/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { signRequestFieldsSchema, signResponseSchema } from './sign'

const decode = (value: unknown) => Schema.decodeUnknownSync(signRequestFieldsSchema)(value)

describe('signRequestFieldsSchema', () => {
  test('accepts a drawn signature with a code', () => {
    expect(
      decode({
        consent: 'true',
        method: 'drawn',
        challengeId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
        code: '042917',
      }).code
    ).toBe('042917')
  })

  test('refuses a missing consent and a code that is not six digits', () => {
    expect(() => decode({ method: 'drawn' })).toThrow()
    expect(() => decode({ consent: 'true', method: 'drawn', code: '12ab' })).toThrow()
  })

  test('a client cannot pass a storage key', () => {
    const decoded = decode({ consent: 'true', method: 'drawn', image: 'buckets/x.png' })
    expect('image' in decoded).toBe(false)
  })
})

describe('signResponseSchema', () => {
  test('carries the evidence id, the instant and the request status', () => {
    expect(
      Schema.decodeSync(signResponseSchema)({
        evidenceId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
        signedAt: '2026-11-02T10:00:00Z',
        status: 'in-progress',
      }).status
    ).toBe('in-progress')
  })
})
