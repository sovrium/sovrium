/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllTablePermissionGroups } from './table-permission-groups-validation'

describe('validateAllTablePermissionGroups', () => {
  test('returns true when no tables are configured', () => {
    expect(validateAllTablePermissionGroups({})).toBe(true)
  })

  test('returns true when tables have no permissions', () => {
    const result = validateAllTablePermissionGroups({
      tables: [{ name: 'campaigns' }, { name: 'invoices' }],
    })
    expect(result).toBe(true)
  })

  test('returns true when permissions use the string form (all / authenticated)', () => {
    const result = validateAllTablePermissionGroups({
      tables: [{ name: 'campaigns', permissions: { read: 'all', comment: 'authenticated' } }],
    })
    expect(result).toBe(true)
  })

  test('returns true when permissions reference only role names (no groups)', () => {
    const result = validateAllTablePermissionGroups({
      tables: [{ name: 'campaigns', permissions: { create: ['admin', 'editor'] } }],
    })
    expect(result).toBe(true)
  })

  test('returns true when every table-level group reference is declared', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [{ name: 'marketing' }, { name: 'finance' }] },
      tables: [
        {
          name: 'campaigns',
          permissions: { create: ['admin', 'group:marketing'], delete: ['group:finance'] },
        },
      ],
    })
    expect(result).toBe(true)
  })

  test('returns true when every field-level group reference is declared', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [{ name: 'finance' }] },
      tables: [
        {
          name: 'invoices',
          permissions: {
            read: ['admin', 'group:finance'],
            fields: [{ field: 'amount', read: ['group:finance'], write: ['admin'] }],
          },
        },
      ],
    })
    expect(result).toBe(true)
  })

  test('returns an error when a table-level permission references an undefined group', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [{ name: 'marketing' }] },
      tables: [{ name: 'secret', permissions: { read: ['group:nonexistent'] } }],
    })
    expect(result).toBe(
      "Table 'secret' permissions.read references undefined group 'group:nonexistent'. " +
        'Declare it in auth.groups.'
    )
  })

  test('returns an error when a field-level permission references an undefined group', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [{ name: 'finance' }] },
      tables: [
        {
          name: 'invoices',
          permissions: {
            read: ['admin', 'group:finance'],
            fields: [{ field: 'amount', read: ['group:ghost'] }],
          },
        },
      ],
    })
    expect(result).toBe(
      "Table 'invoices' permissions.fields 'amount'.read references undefined group " +
        "'group:ghost'. Declare it in auth.groups."
    )
  })

  test('returns an error when no groups are declared at all', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [] },
      tables: [{ name: 'x', permissions: { read: ['group:ghost'] } }],
    })
    expect(result).toBe(
      "Table 'x' permissions.read references undefined group 'group:ghost'. " +
        'Declare it in auth.groups.'
    )
  })

  test('returns an error when auth is entirely absent but a group is referenced', () => {
    const result = validateAllTablePermissionGroups({
      tables: [{ name: 'x', permissions: { read: ['group:ghost'] } }],
    })
    expect(result).toBe(
      "Table 'x' permissions.read references undefined group 'group:ghost'. " +
        'Declare it in auth.groups.'
    )
  })

  test('ignores non-string entries in a permission array', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [{ name: 'marketing' }] },
      tables: [{ name: 'mixed', permissions: { create: ['group:marketing', 42, null] } }],
    })
    expect(result).toBe(true)
  })

  test('checks the share rule among the table operations (PERMISSION_OPS names share)', () => {
    const result = validateAllTablePermissionGroups({
      auth: { groups: [] },
      tables: [{ name: 'budgets', permissions: { share: ['group:ghost'] } }],
    })
    expect(result).toBe(
      "Table 'budgets' permissions.share references undefined group 'group:ghost'. " +
        'Declare it in auth.groups.'
    )
  })
})
