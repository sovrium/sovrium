/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  accountApiKeysResponseSchema,
  accountSessionsResponseSchema,
  accountDeclineInvitationRequestSchema,
  accountDeclineInvitationResponseSchema,
} from './account-lists'

describe('account list responses', () => {
  test('a session row decodes without its token', () => {
    const decoded = decodeOrThrow(accountSessionsResponseSchema)({
      rows: [{ id: 's1', device: 'Firefox on macOS', current: true }],
    })
    expect(decoded.rows[0]?.current).toBe(true)
  })

  test('an API key row needs a name and a prefix', () => {
    expect(() =>
      decodeOrThrow(accountApiKeysResponseSchema)({ rows: [{ id: 'k1', name: 'Job' }] })
    ).toThrow()
  })
})

describe('accountDeclineInvitationRequestSchema', () => {
  test('accepts the token from the invitation link', () => {
    expect(decodeOrThrow(accountDeclineInvitationRequestSchema)({ token: 'abc' })).toEqual({
      token: 'abc',
    })
  })

  test('rejects a body without a token', () => {
    expect(() => decodeOrThrow(accountDeclineInvitationRequestSchema)({})).toThrow()
  })

  test('rejects an empty token', () => {
    expect(() => decodeOrThrow(accountDeclineInvitationRequestSchema)({ token: '' })).toThrow()
  })
})

describe('accountDeclineInvitationResponseSchema', () => {
  test('accepts { declined: true } and nothing else', () => {
    expect(decodeOrThrow(accountDeclineInvitationResponseSchema)({ declined: true })).toEqual({
      declined: true,
    })
    expect(() =>
      decodeOrThrow(accountDeclineInvitationResponseSchema)({ declined: false })
    ).toThrow()
  })
})
