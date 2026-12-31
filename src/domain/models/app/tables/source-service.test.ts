/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaresOutsideTables,
  isOutsideTable,
  outsideColumnOf,
  outsideTableParts,
  outsideTablesOf,
  sourceDeclaresWrite,
  withOwnTablesOnly,
} from './source-service'
import type { TableSource } from './source'

const source: TableSource = {
  connection: 'ops-db',
  table: 'crm.customers',
  primaryKey: 'customer_id',
  columns: { email: 'email_address' },
  write: ['update'],
}

const visits = { name: 'visits' }
const customers = { name: 'customers', source }

describe('outside table sources', () => {
  test('a table with a source is an outside table', () => {
    expect(isOutsideTable(customers)).toBe(true)
    expect(isOutsideTable(visits)).toBe(false)
    expect(outsideTablesOf([visits, customers]).map((t) => t.name)).toEqual(['customers'])
    expect(declaresOutsideTables({ tables: [visits] })).toBe(false)
  })

  test("the engine's own database sees the app without its outside tables", () => {
    const app = { name: 'atelier', tables: [visits, customers] }
    expect(withOwnTablesOnly(app).tables).toEqual([visits])
    const own = { name: 'atelier', tables: [visits] }
    expect(withOwnTablesOnly(own)).toBe(own)
  })

  test('a field reads its mapped column, else the column of its own name', () => {
    expect(outsideColumnOf(source, 'email')).toBe('email_address')
    expect(outsideColumnOf(source, 'company')).toBe('company')
  })

  test('only the declared writes are writes of the source', () => {
    expect(sourceDeclaresWrite(source, 'update')).toBe(true)
    expect(sourceDeclaresWrite(source, 'delete')).toBe(false)
    expect(sourceDeclaresWrite({ ...source, write: undefined }, 'update')).toBe(false)
  })

  test('the outside table splits into its schema and its name', () => {
    expect(outsideTableParts(source)).toEqual({ schema: 'crm', table: 'customers' })
    expect(outsideTableParts({ ...source, table: 'invoices' })).toEqual({ table: 'invoices' })
  })
})
