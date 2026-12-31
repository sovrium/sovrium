/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { functionReachFor } from './function-reach-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'shop',
  auth: { strategies: [{ type: 'emailAndPassword' }], roles: [{ name: 'accountant' }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'customer_id', type: 'integer' },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
      permissions: { read: ['admin', 'member'] },
    },
    {
      id: 2,
      name: 'salaries',
      fields: [
        { id: 1, name: 'employee', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
        { id: 3, name: 'bank_token', type: 'single-line-text', writeOnly: true },
      ],
      permissions: { read: ['admin', 'member'], fields: [{ field: 'amount', read: ['admin'] }] },
    },
    {
      id: 3,
      name: 'notes',
      fields: [{ id: 1, name: 'owner_email', type: 'email' }],
      permissions: { read: ['admin', 'member'] },
      rowLevelPermissions: {
        read: { when: { field: 'owner_email', operator: 'eq', value: '$currentUser.email' } },
      },
    },
    {
      id: 4,
      name: 'board',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: ['group:finance'] },
    },
    {
      id: 5,
      name: 'refunds',
      fields: [{ id: 1, name: 'amount', type: 'decimal' }],
      permissions: { inherit: 'orders', override: { read: ['accountant'] } },
    },
  ],
} as unknown as App

const tablesOf = (role: string) => functionReachFor(app, role).map((reach) => reach.table)
const fieldsOf = (role: string, table: string) =>
  functionReachFor(app, role).find((reach) => reach.table === table)?.fields

describe('functionReachFor', () => {
  test('a table whose read refuses the role has no view', () => {
    expect(tablesOf('viewer')).not.toContain('orders')
    expect(tablesOf('member')).toContain('orders')
  })

  test('a row rule binds a member and not an admin', () => {
    expect(tablesOf('member')).not.toContain('notes')
    expect(tablesOf('admin')).toContain('notes')
  })

  test('a field the member may not read is left out; the admin reads it', () => {
    expect(fieldsOf('member', 'salaries')).toContain('employee')
    expect(fieldsOf('member', 'salaries')).not.toContain('amount')
    expect(fieldsOf('admin', 'salaries')).toContain('amount')
  })

  test('a write-only field is read by nobody, the admin included', () => {
    expect(fieldsOf('admin', 'salaries')).not.toContain('bank_token')
    expect(fieldsOf('member', 'salaries')).not.toContain('bank_token')
  })

  test('a group entry admits no role', () => {
    expect(tablesOf('member')).not.toContain('board')
    expect(tablesOf('viewer')).not.toContain('board')
  })

  test('override is resolved', () => {
    expect(tablesOf('accountant')).toContain('refunds')
    expect(tablesOf('member')).not.toContain('refunds')
  })

  test('the system columns lead the fields', () => {
    expect(fieldsOf('member', 'orders')?.slice(0, 1)).toEqual(['id'])
    expect(fieldsOf('member', 'orders')).toContain('customer_id')
  })
})
