/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { adminRolesResponseSchema } from './roles'

describe('adminRolesResponseSchema', () => {
  test('accepts the body the roles handler answers today', () => {
    const body = {
      roles: [
        { name: 'admin', label: 'Admin', description: null, consoleAccess: true },
        {
          name: 'editor',
          label: 'Editor',
          description: 'Writes and publishes articles.',
          consoleAccess: false,
        },
        { name: 'member', label: 'Member', description: null, consoleAccess: false },
        { name: 'viewer', label: 'Viewer', description: null, consoleAccess: false },
      ],
      total: 4,
    }
    expect(decodeOrThrow(adminRolesResponseSchema)(body)).toEqual(body)
  })

  test('rejects an `items` envelope — the console binds `roles`', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        items: [{ name: 'admin', label: 'Admin', description: null, consoleAccess: true }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('rejects an extra key on the envelope (strict)', () => {
    expect(decodeSafe(adminRolesResponseSchema)({ roles: [], total: 0, holders: [] }).success).toBe(
      false
    )
  })

  test('rejects an empty role name', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: '', label: 'Nobody', description: null }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('requires the description key — null when undescribed, never absent', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: 'editor', label: 'Editor' }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('requires the label — the picker shows it, so a row without one has nothing to show', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: 'admin-viewer', description: null }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('rejects an empty label', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: 'admin-viewer', label: '', description: null }],
        total: 1,
      }).success
    ).toBe(false)
  })
})

describe('adminRoleItem consoleAccess', () => {
  test('a role row says whether it opens the operator console', () => {
    const body = {
      roles: [
        { name: 'admin', label: 'Admin', description: null, consoleAccess: true },
        { name: 'member', label: 'Member', description: null, consoleAccess: false },
      ],
      total: 2,
    }
    expect(decodeOrThrow(adminRolesResponseSchema)(body)).toEqual(body)
  })

  test('requires consoleAccess on every role', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: 'admin', label: 'Admin', description: null }],
        total: 1,
      }).success
    ).toBe(false)
  })

  test('refuses a consoleAccess that is not a boolean', () => {
    expect(
      decodeSafe(adminRolesResponseSchema)({
        roles: [{ name: 'admin', label: 'Admin', description: null, consoleAccess: 'yes' }],
        total: 1,
      }).success
    ).toBe(false)
  })
})
