/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { challengeRequestSchema, challengeResponseSchema } from './challenge'

describe('challenge contract', () => {
  test('the request names a channel and never a destination', () => {
    const request = Schema.decodeUnknownSync(challengeRequestSchema)({
      channel: 'sms',
      phone: '+33639980000',
    })
    expect(request).toEqual({ channel: 'sms' })
  })

  test('a text-message request may carry the email code it follows, never a destination', () => {
    const request = Schema.decodeUnknownSync(challengeRequestSchema)({
      channel: 'sms',
      challengeId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
      code: '042917',
      phone: '+33639980000',
    })
    expect(request).toEqual({
      channel: 'sms',
      challengeId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
      code: '042917',
    })
    expect(() =>
      Schema.decodeSync(challengeRequestSchema)({ channel: 'sms', code: '42' })
    ).toThrow()
  })

  test('the response masks the destination', () => {
    const response = Schema.decodeSync(challengeResponseSchema)({
      challengeId: '3f2b6a1e-8c4d-4e5f-9a0b-1c2d3e4f5a6b',
      channel: 'email',
      destinationHint: 'a•••@example.com',
      expiresAt: '2026-11-02T10:10:00Z',
      resendAfter: '2026-11-02T10:01:00Z',
    })
    expect(response.destinationHint).toBe('a•••@example.com')
  })
})
