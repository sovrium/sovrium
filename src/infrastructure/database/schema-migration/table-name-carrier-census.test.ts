/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census behind `TABLE_NAME_CARRIERS` (`table-name-carriers.ts`).
 *
 * It walks every table the system schema declares to Drizzle, plus the system
 * tables the engine creates by raw DDL, and keeps every column whose name says
 * it holds a table reference. Each one must be either carried by a rename and
 * a drop, or named below with the reason it is not: so the next system table
 * that names an app table cannot miss a rename.
 */

import { describe, expect, test } from 'bun:test'
import { is } from 'drizzle-orm'
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core'
import * as postgresSchema from '../drizzle/schema'
import { commentReadState } from '../drizzle/schema/comment-read-state'
import { TABLE_NAME_CARRIERS } from './table-name-carriers'

/** A column name that holds a table reference. */
const TABLE_REFERENCE = /(^|_)(table|tbl)(_|$)/

/**
 * Tables the engine creates by raw DDL, with their table-reference columns:
 * the delivery log of outgoing webhooks lives in `public`.
 */
const RAW_DDL_COLUMNS: readonly string[] = ['_webhook_deliveries.table_name']

/** The columns that hold a table reference and are not carried here, each with its reason. */
const NOT_CARRIED: Readonly<Record<string, string>> = {
  'activity_logs.table_name':
    'carried by `table-activity-entries.ts` (moved on a rename, values blanked on a drop)',
  'activity_logs.table_id':
    'the config id of the table, unchanged by a rename; the entry itself follows its table_name',
  'record_translations.table_name':
    'carried by `translation-memory-step.ts`; deleted with an undeclared table',
  'automation_approval_requests.record_table': 'carried by `approval-locks-step.ts`',
  'automation_approval_tables.table_name': 'carried by `approval-locks-step.ts`',
  'search_index.table_name':
    'a retired table no code writes or reads, kept until a migration drops it',
  'search_indexes.table_name':
    'a retired table no code writes or reads, kept until a migration drops it',
}

const declaredColumns = (): readonly string[] => [
  ...Object.values(postgresSchema).flatMap((value) => {
    if (!is(value, PgTable)) return []
    const config = getTableConfig(value)
    if (config.schema !== 'system') return []
    return config.columns
      .filter((column) => TABLE_REFERENCE.test(column.name))
      .map((column) => `${config.name}.${column.name}`)
  }),
  ...getTableConfig(commentReadState)
    .columns.filter((column) => TABLE_REFERENCE.test(column.name))
    .map((column) => `comment_read_state.${column.name}`),
  ...RAW_DDL_COLUMNS,
]

describe('table-name carrier census', () => {
  const carried = new Set(TABLE_NAME_CARRIERS.map((c) => `${c.table}.${c.column}`))

  test('every column holding a table reference is carried or named with its reason', () => {
    const unaccounted = declaredColumns().filter(
      (column) => !carried.has(column) && NOT_CARRIED[column] === undefined
    )
    expect(unaccounted).toEqual([])
  })

  test('no column is both carried and excused', () => {
    expect([...carried].filter((column) => NOT_CARRIED[column] !== undefined)).toEqual([])
  })

  test('every carried and excused column still exists', () => {
    const declared = new Set(declaredColumns())
    expect(
      [...carried, ...Object.keys(NOT_CARRIED)].filter((column) => !declared.has(column))
    ).toEqual([])
  })

  test('a signing request is read through a rename, never moved, and retained on a drop', () => {
    // Read-resolved: the evidence guard refuses any change of a request's table,
    // so every reader resolves the name it was sent under to the table's
    // current name through the recorded snapshots.
    expect(
      TABLE_NAME_CARRIERS.filter((carrier) => carrier.onRename === 'frozen').map(
        (carrier) => `${carrier.table}.${carrier.column}:${carrier.onDrop}`
      )
    ).toEqual(['signature_requests.table_name:retain'])
  })

  test('the census finds the carriers it was written against', () => {
    expect(declaredColumns().length).toBeGreaterThanOrEqual(TABLE_NAME_CARRIERS.length)
  })
})
