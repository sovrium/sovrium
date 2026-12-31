/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapUserRoleToMcpRole } from './caller-tier'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

const app = {
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [
      { name: 'contributor', level: 30 },
      { name: 'director', level: 90 },
    ],
  },
} as unknown as AdminRoleResolvable

describe('mapUserRoleToMcpRole', () => {
  test('an account holding no role maps to no tier, never member', () => {
    expect(mapUserRoleToMcpRole(undefined, app)).toBeUndefined()
    expect(mapUserRoleToMcpRole(null, app)).toBeUndefined()
    expect(mapUserRoleToMcpRole('', app)).toBeUndefined()
  })

  test('a role the app does not declare maps to no tier', () => {
    expect(mapUserRoleToMcpRole('bookkeeper', app)).toBeUndefined()
  })

  test('declared and built-in roles keep their tier', () => {
    expect(mapUserRoleToMcpRole('admin', app)).toBe('admin')
    expect(mapUserRoleToMcpRole('director', app)).toBe('admin')
    expect(mapUserRoleToMcpRole('viewer', app)).toBe('viewer')
    expect(mapUserRoleToMcpRole('member', app)).toBe('member')
    expect(mapUserRoleToMcpRole('contributor', app)).toBe('member')
  })
})
