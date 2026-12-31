/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateUserAccessChange, validateUserAccessInput } from './user-access-validation'

const validContext = {
  scopeTables: ['clients', 'projects'],
  roleNames: ['customer-admin', 'customer-member', 'engineer'],
}

describe('validateUserAccessInput', () => {
  test('accepts a fully valid row', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: ['c1'],
        role: 'customer-admin',
      },
      validContext
    )
    expect(result).toBeUndefined()
  })

  test('accepts multi-record record_ids', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'projects',
        record_ids: ['p1', 'p2', 'p3'],
        role: 'customer-member',
      },
      validContext
    )
    expect(result).toBeUndefined()
  })

  test('rejects missing user_id', () => {
    const result = validateUserAccessInput(
      { table_slug: 'clients', record_ids: ['c1'], role: 'customer-admin' },
      validContext
    )
    expect(result?.field).toBe('user_id')
  })

  test('rejects unknown table_slug', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'orgs',
        record_ids: ['x'],
        role: 'customer-admin',
      },
      validContext
    )
    expect(result?.field).toBe('table_slug')
    expect(result?.message).toContain('scopeTables')
  })

  test('rejects unknown role', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: ['c1'],
        role: 'superadmin',
      },
      validContext
    )
    expect(result?.field).toBe('role')
  })

  test('rejects empty record_ids array', () => {
    const result = validateUserAccessInput(
      { user_id: 'u1', table_slug: 'clients', record_ids: [], role: 'customer-admin' },
      validContext
    )
    expect(result?.field).toBe('record_ids')
  })

  test('rejects record_ids that contains a non-string', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: ['c1', 42],
        role: 'customer-admin',
      },
      validContext
    )
    expect(result?.field).toBe('record_ids')
  })

  test('rejects record_ids that contains an empty string', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: ['c1', ''],
        role: 'customer-admin',
      },
      validContext
    )
    expect(result?.field).toBe('record_ids')
  })

  test('rejects record_ids that is not an array', () => {
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: 'c1',
        role: 'customer-admin',
      },
      validContext
    )
    expect(result?.field).toBe('record_ids')
  })

  test('does NOT accept built-in roles when not declared in auth.roles', () => {
    // Spec note: user_access role is independent of Better Auth global role.
    // Only roles declared in auth.roles[] are accepted.
    const result = validateUserAccessInput(
      {
        user_id: 'u1',
        table_slug: 'clients',
        record_ids: ['c1'],
        role: 'admin', // Built-in Better Auth role, not in customer roles
      },
      validContext
    )
    expect(result?.field).toBe('role')
  })
})

describe('validateUserAccessChange', () => {
  test('accepts a change of records, of role, or of both', () => {
    expect(validateUserAccessChange({ record_ids: ['p2'] }, validContext)).toBeUndefined()
    expect(validateUserAccessChange({ role: 'engineer' }, validContext)).toBeUndefined()
    expect(
      validateUserAccessChange({ record_ids: ['p1', 'p2'], role: 'engineer' }, validContext)
    ).toBeUndefined()
  })

  test('refuses a change of account or of table', () => {
    expect(validateUserAccessChange({ user_id: 'u2' }, validContext)?.field).toBe('user_id')
    expect(
      validateUserAccessChange({ table_slug: 'clients', role: 'engineer' }, validContext)?.field
    ).toBe('table_slug')
  })

  test('refuses an empty change, an empty record list and an undeclared role', () => {
    expect(validateUserAccessChange({}, validContext)?.field).toBe('record_ids')
    expect(validateUserAccessChange({ record_ids: [] }, validContext)?.field).toBe('record_ids')
    expect(validateUserAccessChange({ role: 'superadmin' }, validContext)?.field).toBe('role')
  })
})
