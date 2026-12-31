/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  activityForgetStatement,
  activityRenameStatements,
  droppedLoggedNames,
} from './table-activity-entries'
import type { Table } from '@/domain/models/app/tables'

const declared = (...names: readonly string[]): readonly Table[] =>
  names.map((name, index) => ({ id: index + 1, name, fields: [] }) as unknown as Table)

describe('activityRenameStatements', () => {
  test('moves each renamed table to its new name, both names bound', () => {
    const renames = new Map([
      ['clients', 'customers'],
      ['Open Orders', 'orders'],
    ])
    expect(activityRenameStatements('postgres', renames)).toEqual([
      {
        sql: 'UPDATE system.activity_logs SET table_name = $1 WHERE table_name = $2',
        params: ['customers', 'clients'],
      },
      {
        sql: 'UPDATE system.activity_logs SET table_name = $1 WHERE table_name = $2',
        params: ['orders', 'Open Orders'],
      },
    ])
  })

  test('addresses the SQLite system table by its prefixed name', () => {
    const [statement] = activityRenameStatements('sqlite', new Map([['a', 'b']]))
    expect(statement?.sql).toBe(
      'UPDATE system_activity_logs SET table_name = $1 WHERE table_name = $2'
    )
  })

  test('issues nothing without a rename', () => {
    expect(activityRenameStatements('sqlite', new Map())).toEqual([])
  })

  test('never writes a table name into the statement text', () => {
    const [statement] = activityRenameStatements('postgres', new Map([["x'; DROP", 'y']]))
    expect(statement?.sql).not.toContain('DROP')
    expect(statement?.params).toEqual(['y', "x'; DROP"])
  })
})

describe('activityForgetStatement', () => {
  test('blanks both value sides on PostgreSQL, the name bound', () => {
    const statement = activityForgetStatement('postgres', 'archived_campaigns')
    expect(statement.sql).toContain("SET changes = changes - 'before' - 'after'")
    expect(statement.sql).toContain('UPDATE system.activity_logs')
    expect(statement.sql).toContain('WHERE table_name = $1')
    expect(statement.sql).not.toContain('archived_campaigns')
    expect(statement.params).toEqual(['archived_campaigns'])
  })

  test('blanks both value sides on SQLite, the name bound', () => {
    const statement = activityForgetStatement('sqlite', 'archived_campaigns')
    expect(statement.sql).toContain("json_remove(changes, '$.before', '$.after')")
    expect(statement.sql).toContain('UPDATE system_activity_logs')
    expect(statement.sql).not.toContain('archived_campaigns')
    expect(statement.params).toEqual(['archived_campaigns'])
  })
})

describe('droppedLoggedNames', () => {
  test('matches a logged name to its dropped relation through the sanitised name', () => {
    expect(
      droppedLoggedNames(['Archived Campaigns', 'programmes'], ['archived_campaigns'], [])
    ).toEqual(['Archived Campaigns'])
  })

  test('matches the base table behind a dropped view-backed table', () => {
    expect(droppedLoggedNames(['ledger'], ['ledger_base'], [])).toEqual(['ledger'])
  })

  test('never touches a name the config still declares', () => {
    expect(droppedLoggedNames(['ledger'], ['ledger_base', 'ledger'], declared('ledger'))).toEqual(
      []
    )
  })

  test('leaves the entries of tables nothing dropped', () => {
    expect(droppedLoggedNames(['programmes', 'clients'], ['archived_campaigns'], [])).toEqual([])
  })
})
