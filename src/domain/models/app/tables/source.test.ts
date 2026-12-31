/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { TableSourceSchema } from './source'
import { TableSchema } from './table'

const source = (extra: Readonly<Record<string, unknown>>) =>
  Schema.decodeResult(TableSourceSchema)({
    connection: 'ops-db',
    table: 'crm.customers',
    primaryKey: 'customer_id',
    ...extra,
  })

describe('TableSourceSchema', () => {
  test('accepts a read-only source with no column renamed', () => {
    expect(source({})._tag).toBe('Success')
  })

  test('accepts renamed columns, declared writes and a personal-data declaration', () => {
    expect(
      source({
        columns: { email: 'email_address', tier: 'customer_tier' },
        write: ['create', 'update'],
        personalData: { userField: 'email', erasure: 'delete' },
      })._tag
    ).toBe('Success')
  })

  test('refuses a table, a key or a column that is not a plain SQL name', () => {
    expect(source({ table: 'crm.customers; DROP TABLE x' })._tag).toBe('Failure')
    expect(source({ table: 'a.b.c' })._tag).toBe('Failure')
    expect(source({ primaryKey: 'customer id' })._tag).toBe('Failure')
    expect(source({ columns: { email: 'email"--' } })._tag).toBe('Failure')
  })

  test('refuses an unknown write, an empty write list, and an unknown erasure', () => {
    expect(source({ write: ['truncate'] })._tag).toBe('Failure')
    expect(source({ write: [] })._tag).toBe('Failure')
    expect(source({ personalData: { userField: 'email', erasure: 'keep' } })._tag).toBe('Failure')
  })

  test('is read as the source of a table', () => {
    const table = Schema.decodeSync(TableSchema)({
      id: 40,
      name: 'customers',
      fields: [{ id: 1, name: 'email', type: 'email' }],
      source: { connection: 'ops-db', table: 'crm.customers', primaryKey: 'customer_id' },
    })
    expect(table.source?.table).toBe('crm.customers')
  })
})
