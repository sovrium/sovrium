/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllRoleReferences } from './role-validation'

describe('validateAllRoleReferences', () => {
  test('should return true when no permissions reference roles', () => {
    const result = validateAllRoleReferences({})
    expect(result).toBe(true)
  })

  test('should return true when all roles are built-in', () => {
    const result = validateAllRoleReferences({
      tables: [{ name: 'tasks', permissions: { create: ['admin', 'member'] } }],
    })
    expect(result).toBe(true)
  })

  test('should return true when custom roles are defined and referenced', () => {
    const result = validateAllRoleReferences({
      auth: { roles: [{ name: 'editor' }] },
      tables: [{ name: 'posts', permissions: { create: ['editor'] } }],
    })
    expect(result).toBe(true)
  })

  test('should return true for undefined role in table permissions when auth.roles not defined', () => {
    // Without auth.roles, any role name is accepted (no cross-validation)
    const result = validateAllRoleReferences({
      tables: [{ name: 'posts', permissions: { create: ['nonexistent'] } }],
    })
    expect(result).toBe(true)
  })

  test('should return error for undefined role in table permissions when auth.roles is defined', () => {
    const result = validateAllRoleReferences({
      auth: { roles: [{ name: 'editor' }] },
      tables: [{ name: 'posts', permissions: { create: ['nonexistent'] } }],
    })
    expect(typeof result).toBe('string')
    expect(result).toContain('nonexistent')
    expect(result).toContain('undefined role')
  })

  test('should return true for bucket permissions with unknown role when auth.roles not defined', () => {
    // Without auth.roles, any role name is accepted (no cross-validation)
    const result = validateAllRoleReferences({
      buckets: [{ name: 'images', permissions: { upload: ['ghost_role'] } }],
    })
    expect(result).toBe(true)
  })

  test('should validate bucket permissions when auth.roles is defined', () => {
    const result = validateAllRoleReferences({
      auth: { roles: [{ name: 'existing' }] },
      buckets: [{ name: 'images', permissions: { upload: ['ghost_role'] } }],
    })
    expect(typeof result).toBe('string')
    expect(result).toContain('ghost_role')
  })

  test('should validate automation trigger permissions when auth.roles is defined', () => {
    const result = validateAllRoleReferences({
      auth: { roles: [{ name: 'editor' }] },
      automations: [{ name: 'notify', permissions: { trigger: ['phantom'] } }],
    })
    expect(typeof result).toBe('string')
    expect(result).toContain('phantom')
  })

  test('should validate agent trigger permissions when auth.roles is defined', () => {
    const result = validateAllRoleReferences({
      auth: { roles: [{ name: 'editor' }] },
      agents: [{ name: 'bot', permissions: { trigger: ['unknown_role'] } }],
    })
    expect(typeof result).toBe('string')
    expect(result).toContain('unknown_role')
  })

  test('should return true with empty arrays', () => {
    const result = validateAllRoleReferences({
      tables: [],
      buckets: [],
      automations: [],
      agents: [],
    })
    expect(result).toBe(true)
  })
})
