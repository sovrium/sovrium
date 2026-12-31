/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  getBaseFields,
  getInsertCreatedAtColumn,
  getInsertIdExpression,
  getInsertValueExpressions,
  getUpdateBaseFields,
} from './lookup-view-write-columns'
import type { Table } from '@/domain/models/app/tables'

/**
 * The INSTEAD OF UPDATE trigger's writable column list.
 *
 * `getBaseFields` enumerates DECLARED fields only, but a view-backed table's
 * base carries an automatic `deleted_at` column (soft-delete-by-default) that
 * the platform writes by that literal name. Left out of the SET list, it would
 * make every soft delete on a view-backed table a silent no-op: the trigger
 * returns NEW, so `RETURNING id` yields a row and the route answers 204 while
 * nothing is written.
 *
 * These cases pin the exact predicate — presence by NAME across ALL declared
 * fields, matching `generateDeletedAtColumn`'s suppression check — because the
 * two easy mis-readings both produce a broken trigger: keying off the field
 * TYPE misses the automatic column, and keying off `getBaseFields()` would
 * re-append `deleted_at` for a computed field of that name whose base column
 * was never created.
 */
const tableOf = (fields: Table['fields']): Table =>
  ({ id: 1, name: 'products', fields }) as unknown as Table

describe('getUpdateBaseFields', () => {
  test('appends the automatic deleted_at when no field is named deleted_at', () => {
    const table = tableOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'total_moved', type: 'rollup' },
    ] as unknown as Table['fields'])

    expect(getBaseFields(table)).toEqual(['name'])
    expect(getUpdateBaseFields(table)).toEqual(['name', 'deleted_at'])
  })

  test('appends deleted_at even when a tombstone field carries a custom name', () => {
    // `archived_at` is a `deleted-at` field, so it IS a writable base column —
    // but the platform still writes the hardcoded `deleted_at`, and the custom
    // name does not suppress the automatic column. Both must be writable.
    const table = tableOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'archived_at', type: 'deleted-at' },
    ] as unknown as Table['fields'])

    expect(getUpdateBaseFields(table)).toEqual(['name', 'archived_at', 'deleted_at'])
  })

  test('does not duplicate deleted_at when the field is declared under that name', () => {
    const table = tableOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'deleted_at', type: 'deleted-at' },
    ] as unknown as Table['fields'])

    expect(getUpdateBaseFields(table)).toEqual(['name', 'deleted_at'])
  })

  test('appends the engine column when a field of another type is named deleted_at', () => {
    // A field named `deleted_at` of another type (here a formula) is the
    // engine's trash date: the DDL builds the automatic column instead of the
    // field's, so it is written as for a table declaring no such field.
    const table = tableOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'deleted_at', type: 'formula' },
    ] as unknown as Table['fields'])

    expect(getBaseFields(table)).toEqual(['name'])
    expect(getUpdateBaseFields(table)).toEqual(['name', 'deleted_at'])
  })
})

describe('getBaseFields — fields without a base column', () => {
  test('leaves a button out of the insert and update column lists', () => {
    // A button carries no column, so the trigger does not name it: naming it
    // would fail every insert and update through a view-backed table (one
    // holding a lookup).
    const table = tableOf([
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'owner', type: 'relationship', relatedTable: 'people' },
      { id: 3, name: 'owner_name', type: 'lookup' },
      { id: 4, name: 'notify', type: 'button' },
    ] as unknown as Table['fields'])

    expect(getBaseFields(table)).toEqual(['title', 'owner'])
    expect(getUpdateBaseFields(table)).toEqual(['title', 'owner', 'deleted_at'])
    expect(getInsertValueExpressions(table, 'sqlite')).toHaveLength(2)
  })

  test('leaves a count and a button out together', () => {
    const table = tableOf([
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'task_count', type: 'count' },
      { id: 3, name: 'archive', type: 'button' },
    ] as unknown as Table['fields'])

    expect(getBaseFields(table)).toEqual(['name'])
  })
})

describe('getInsertValueExpressions — an autonumber beside a computed field', () => {
  const repairs = {
    id: 2,
    name: 'repairs',
    fields: [
      { id: 1, name: 'work', type: 'single-line-text' },
      { id: 2, name: 'ticket', type: 'autonumber' },
      { id: 3, name: 'order', type: 'autonumber' },
      { id: 4, name: 'bike_model', type: 'lookup' },
    ],
  } as unknown as Table

  test('PostgreSQL keeps a given number and takes the next one of the base table when none is given', () => {
    expect(getInsertValueExpressions(repairs, 'postgres')).toEqual([
      'NEW.work',
      `COALESCE(NEW.ticket, nextval(pg_get_serial_sequence('repairs_base', 'ticket')))`,
      `COALESCE(NEW."order", nextval(pg_get_serial_sequence('repairs_base', 'order')))`,
    ])
  })

  test('SQLite passes the number through: its trigger assigns a missing one after the insert', () => {
    expect(getInsertValueExpressions(repairs, 'sqlite')).toEqual([
      'NEW.work',
      'NEW.ticket',
      'NEW."order"',
    ])
  })
})

describe('getInsertIdExpression', () => {
  test('a serial id takes the next number of the base table when none is given', () => {
    expect(getInsertIdExpression(tableOf([]), 'products_base', 'postgres')).toBe(
      `COALESCE(NEW.id, nextval(pg_get_serial_sequence('products_base', 'id')))`
    )
  })
})

describe('getInsertCreatedAtColumn', () => {
  test('carries the automatic created_at, falling back to the column default', () => {
    const { fields, values } = getInsertCreatedAtColumn(
      tableOf([{ id: 1, name: 'quote_count', type: 'count' }] as unknown as Table['fields']),
      'sqlite'
    )
    expect(fields).toEqual(['created_at'])
    expect(values).toHaveLength(1)
    expect(values[0]).toStartWith('COALESCE(NEW.')
    expect(values[0]).toContain('created_at')
  })

  test('carries nothing when the table declares a field named created_at', () => {
    const table = tableOf([
      { id: 1, name: 'created_at', type: 'created-at' },
    ] as unknown as Table['fields'])
    expect(getInsertCreatedAtColumn(table, 'sqlite')).toEqual({ fields: [], values: [] })
  })
})
