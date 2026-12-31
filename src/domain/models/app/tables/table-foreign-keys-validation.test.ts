/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateCompositeForeignKeys } from './table-foreign-keys-validation'

const tenantUsers = {
  name: 'tenant_users',
  fields: [{ name: 'tenant_id' }, { name: 'user_id' }],
}

const permissionsWith = (foreignKey: {
  readonly fields: readonly string[]
  readonly referencedTable: string
  readonly referencedFields: readonly string[]
}) => ({
  name: 'permissions',
  fields: [{ name: 'tenant_id' }, { name: 'user_id' }],
  foreignKeys: [{ name: 'fk_permissions_tenant_user', ...foreignKey }],
})

describe('validateCompositeForeignKeys', () => {
  test('a key whose columns and table all exist holds', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id', 'user_id'],
      referencedTable: 'tenant_users',
      referencedFields: ['tenant_id', 'user_id'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBeUndefined()
  })

  test('the system id column can be referenced', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id'],
      referencedTable: 'tenant_users',
      referencedFields: ['id'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBeUndefined()
  })

  test('a table with no foreignKeys has nothing to check', () => {
    expect(validateCompositeForeignKeys([tenantUsers])).toBeUndefined()
  })

  test('a local field that does not exist is named', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id', 'user id'],
      referencedTable: 'tenant_users',
      referencedFields: ['tenant_id', 'user_id'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBe(
      'Foreign key "fk_permissions_tenant_user" on table "permissions": field "user id" does not exist on the table'
    )
  })

  test('a referenced table that does not exist is named, however it is spelt', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id'],
      referencedTable: 'tenant_users(id); DROP TABLE permissions; --',
      referencedFields: ['id'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBe(
      'Foreign key "fk_permissions_tenant_user" on table "permissions": referencedTable "tenant_users(id); DROP TABLE permissions; --" does not exist'
    )
  })

  test('a referenced field that does not exist is named with its table', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id', 'user_id'],
      referencedTable: 'tenant_users',
      referencedFields: ['tenant_id', 'id); DROP TABLE x; --'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBe(
      'Foreign key "fk_permissions_tenant_user" on table "permissions": referenced field "id); DROP TABLE x; --" does not exist on table "tenant_users"'
    )
  })

  test('fields and referencedFields must pair up by position', () => {
    const permissions = permissionsWith({
      fields: ['tenant_id', 'user_id'],
      referencedTable: 'tenant_users',
      referencedFields: ['tenant_id'],
    })
    expect(validateCompositeForeignKeys([tenantUsers, permissions])).toBe(
      'Foreign key "fk_permissions_tenant_user" on table "permissions": fields lists 2 column(s) but referencedFields lists 1; they are matched by position'
    )
  })
})
