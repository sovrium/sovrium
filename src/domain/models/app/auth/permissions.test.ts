/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  PermissionValueSchema,
  hasPermission,
  isAdminRole,
  checkPermissionWithAdminOverride,
  extractRolesFromPermission,
} from './permissions'

// ---------------------------------------------------------------------------
// PermissionValueSchema
// ---------------------------------------------------------------------------

describe('PermissionValueSchema', () => {
  test('accepts "all" literal', () => {
    const result = Schema.decodeSync(PermissionValueSchema)('all')
    expect(result).toBe('all')
  })

  test('accepts "authenticated" literal', () => {
    const result = Schema.decodeSync(PermissionValueSchema)('authenticated')
    expect(result).toBe('authenticated')
  })

  test('accepts single-role array', () => {
    const result = Schema.decodeSync(PermissionValueSchema)(['admin'])
    expect(result).toEqual(['admin'])
  })

  test('accepts multi-role array', () => {
    const result = Schema.decodeSync(PermissionValueSchema)(['admin', 'editor'])
    expect(result).toEqual(['admin', 'editor'])
  })

  test('rejects unknown string literal', () => {
    expect(() => Schema.decodeUnknownSync(PermissionValueSchema)('unknown')).toThrow()
  })

  test('rejects empty array', () => {
    expect(() => Schema.decodeSync(PermissionValueSchema)([])).toThrow()
  })

  test('rejects null', () => {
    expect(() => Schema.decodeUnknownSync(PermissionValueSchema)(null)).toThrow()
  })

  test('rejects object', () => {
    expect(() => Schema.decodeUnknownSync(PermissionValueSchema)({ type: 'public' })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// hasPermission
// ---------------------------------------------------------------------------

describe('hasPermission', () => {
  test('returns false for undefined permission', () => {
    expect(hasPermission(undefined, 'admin')).toBe(false)
  })

  test('returns true for "all"', () => {
    expect(hasPermission('all', 'viewer')).toBe(true)
  })

  test('returns true for "authenticated"', () => {
    expect(hasPermission('authenticated', 'viewer')).toBe(true)
  })

  test('returns true when role is in array', () => {
    expect(hasPermission(['admin', 'editor'], 'editor')).toBe(true)
  })

  test('returns false when role is not in array', () => {
    expect(hasPermission(['admin', 'editor'], 'viewer')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// isAdminRole
// ---------------------------------------------------------------------------

describe('isAdminRole', () => {
  test('returns true for admin', () => {
    expect(isAdminRole('admin')).toBe(true)
  })

  test('returns false for member', () => {
    expect(isAdminRole('member')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// checkPermissionWithAdminOverride
// ---------------------------------------------------------------------------

describe('checkPermissionWithAdminOverride', () => {
  test('returns true when isAdmin is true regardless of permission', () => {
    expect(checkPermissionWithAdminOverride(true, undefined, 'admin')).toBe(true)
  })

  test('falls back to hasPermission when not admin', () => {
    expect(checkPermissionWithAdminOverride(false, ['editor'], 'editor')).toBe(true)
    expect(checkPermissionWithAdminOverride(false, ['editor'], 'viewer')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// extractRolesFromPermission
// ---------------------------------------------------------------------------

describe('extractRolesFromPermission', () => {
  test('returns empty for undefined', () => {
    expect(extractRolesFromPermission(undefined)).toEqual([])
  })

  test('returns empty for "all"', () => {
    expect(extractRolesFromPermission('all')).toEqual([])
  })

  test('returns empty for "authenticated"', () => {
    expect(extractRolesFromPermission('authenticated')).toEqual([])
  })

  test('returns role names for array', () => {
    expect(extractRolesFromPermission(['admin', 'editor'])).toEqual(['admin', 'editor'])
  })
})
