/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { toGrantingRole } from './granting-role-service'

const app = { auth: { roles: [{ name: 'editor', level: 30 }] } }

describe('toGrantingRole', () => {
  test('an absent or empty stored role grants nothing', () => {
    expect(toGrantingRole(undefined, app)).toBe(NO_GRANT_ROLE)
    expect(toGrantingRole(null, app)).toBe(NO_GRANT_ROLE)
    expect(toGrantingRole('', app)).toBe(NO_GRANT_ROLE)
  })

  test('a role the app does not declare grants nothing', () => {
    expect(toGrantingRole('contractor', app)).toBe(NO_GRANT_ROLE)
    expect(toGrantingRole('member,viewer', app)).toBe(NO_GRANT_ROLE)
  })

  test('built-in, operator-tier and declared roles pass through unchanged', () => {
    expect(toGrantingRole('member', app)).toBe('member')
    expect(toGrantingRole('viewer', app)).toBe('viewer')
    expect(toGrantingRole('admin', app)).toBe('admin')
    expect(toGrantingRole('admin-viewer', app)).toBe('admin-viewer')
    expect(toGrantingRole('editor', app)).toBe('editor')
  })

  test('an app declaring no role keeps only the built-in and operator-tier names', () => {
    expect(toGrantingRole('member', {})).toBe('member')
    expect(toGrantingRole('editor', {})).toBe(NO_GRANT_ROLE)
  })
})
