/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthAccessRequestsSchema } from './access-requests'

const decode = Schema.decodeUnknownSync(AuthAccessRequestsSchema)

describe('AuthAccessRequestsSchema', () => {
  test('accepts the roles alone, leaving kinds, requesters and approvers to their defaults', () => {
    expect(decode({ roles: ['viewer'] })).toEqual({ roles: ['viewer'] })
  })

  test('accepts every key', () => {
    const config = {
      roles: ['viewer', 'member'],
      kinds: ['invite' as const],
      requesters: ['member'],
      approvers: ['admin'],
    }
    expect(decode(config)).toEqual(config)
  })

  test('refuses a block without roles, and an empty list', () => {
    expect(() => decode({})).toThrow()
    expect(() => decode({ roles: [] })).toThrow(/roles is empty/)
    expect(() => decode({ roles: ['viewer'], approvers: [] })).toThrow(/approvers is empty/)
    expect(() => decode({ roles: ['viewer'], kinds: [] })).toThrow(/kinds is empty/)
  })

  test('refuses a role or a kind named twice', () => {
    expect(() => decode({ roles: ['viewer', 'viewer'] })).toThrow(/"viewer" twice/)
    expect(() => decode({ roles: ['viewer'], kinds: ['role', 'role'] })).toThrow(/"role" twice/)
  })

  test('refuses an unknown kind', () => {
    expect(() => decode({ roles: ['viewer'], kinds: ['delete'] })).toThrow()
  })
})
