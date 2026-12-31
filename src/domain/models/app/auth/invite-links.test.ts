/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthInviteLinksSchema } from './invite-links'

const decode = Schema.decodeUnknownSync(AuthInviteLinksSchema)

describe('AuthInviteLinksSchema', () => {
  test('should accept the roles a link may grant, alone or with creators and a lifetime', () => {
    expect(decode({ roles: ['member', 'viewer'] }).roles).toEqual(['member', 'viewer'])
    expect(
      decode({ roles: ['viewer'], creators: ['admin', 'manager'], maxLifetime: '30d' }).maxLifetime
    ).toBe('30d')
  })

  test('should refuse an empty or repeated role list', () => {
    expect(() => decode({ roles: [] })).toThrow(/is empty/)
    expect(() => decode({ roles: ['member', 'member'] })).toThrow(/twice/)
    expect(() => decode({ roles: ['member'], creators: [] })).toThrow(/creators is empty/)
  })

  test('should take a lifetime in whole days, at most 90d', () => {
    expect(() => decode({ roles: ['member'], maxLifetime: '48h' })).toThrow(/number of days/)
    expect(() => decode({ roles: ['member'], maxLifetime: '91d' })).toThrow(/longer than 90d/)
    expect(decode({ roles: ['member'], maxLifetime: '90d' }).maxLifetime).toBe('90d')
  })
})
