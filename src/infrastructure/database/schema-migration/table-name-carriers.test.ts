/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  carrierDropStatements,
  carrierRenameStatements,
  deferredTriggerFlushStatements,
  droppedTableIds,
  systemTableListSql,
  TABLE_NAME_CARRIERS,
  type TableNameCarrier,
} from './table-name-carriers'

const carrier = (table: string, column = 'table_name'): TableNameCarrier => {
  const found = TABLE_NAME_CARRIERS.find((c) => c.table === table && c.column === column)
  if (found === undefined) throw new Error(`no carrier ${table}.${column}`)
  return found
}

describe('carrierRenameStatements', () => {
  test('moves a history carrier to the new name, both names bound, nothing deleted', () => {
    expect(
      carrierRenameStatements(
        'postgres',
        carrier('automation_run_refs'),
        new Map([['notes', 'messages']])
      )
    ).toEqual([
      {
        sql: 'UPDATE system.automation_run_refs SET table_name = $1 WHERE table_name = $2',
        params: ['messages', 'notes'],
      },
    ])
  })

  test('deletes the rows already under the new name before moving an authority', () => {
    expect(
      carrierRenameStatements(
        'postgres',
        carrier('record_shares'),
        new Map([['budgets', 'expenses']])
      )
    ).toEqual([
      { sql: 'DELETE FROM system.record_shares WHERE table_name = $1', params: ['expenses'] },
      {
        sql: 'UPDATE system.record_shares SET table_name = $1 WHERE table_name = $2',
        params: ['expenses', 'budgets'],
      },
    ])
  })

  test('addresses the SQLite system table by its prefixed name, and the grant by its slug', () => {
    const [remove, move] = carrierRenameStatements(
      'sqlite',
      carrier('user_access', 'table_slug'),
      new Map([['projects', 'engagements']])
    )
    expect(remove?.sql).toBe('DELETE FROM system_user_access WHERE table_slug = $1')
    expect(move?.sql).toBe('UPDATE system_user_access SET table_slug = $1 WHERE table_slug = $2')
  })

  test('addresses the delivery log in the public namespace on both engines', () => {
    const deliveries = carrier('_webhook_deliveries')
    for (const dialect of ['postgres', 'sqlite'] as const) {
      expect(carrierRenameStatements(dialect, deliveries, new Map([['a', 'b']]))[0]?.sql).toBe(
        'UPDATE _webhook_deliveries SET table_name = $1 WHERE table_name = $2'
      )
    }
  })

  test('issues one move (and one delete) per renamed table', () => {
    const statements = carrierRenameStatements(
      'postgres',
      carrier('read_state'),
      new Map([
        ['a', 'b'],
        ['c', 'd'],
      ])
    )
    expect(statements.map((s) => s.params)).toEqual([['b'], ['b', 'a'], ['d'], ['d', 'c']])
  })

  test('never moves a signing request: its table is frozen by the evidence guard', () => {
    expect(
      carrierRenameStatements('postgres', carrier('signature_requests'), new Map([['a', 'b']]))
    ).toEqual([])
  })

  test('never writes a table name into the statement text', () => {
    const statements = carrierRenameStatements(
      'postgres',
      carrier('calendar_feed_tokens'),
      new Map([["x'; DROP", 'y']])
    )
    expect(statements.every((s) => !s.sql.includes('DROP'))).toBe(true)
    expect(statements.at(-1)?.params).toEqual(['y', "x'; DROP"])
  })
})

describe('carrierDropStatements', () => {
  test('deletes the shares, grants, comments and notifications of the dropped table', () => {
    expect(
      [
        carrier('record_shares'),
        carrier('user_access', 'table_slug'),
        carrier('record_comments', 'table_id'),
        carrier('notifications', 'source_table'),
      ].flatMap((c) => carrierDropStatements('postgres', c, 'archived_campaigns'))
    ).toEqual([
      {
        sql: 'DELETE FROM system.record_shares WHERE table_name = $1',
        params: ['archived_campaigns'],
      },
      {
        sql: 'DELETE FROM system.user_access WHERE table_slug = $1',
        params: ['archived_campaigns'],
      },
      {
        sql: 'DELETE FROM system.record_comments WHERE table_id = $1',
        params: ['archived_campaigns'],
      },
      {
        sql: 'DELETE FROM system.notifications WHERE source_table = $1',
        params: ['archived_campaigns'],
      },
    ])
  })

  test('unlinks a top-level form submission from the dropped table and deletes a share-link copy', () => {
    expect(
      carrierDropStatements('sqlite', carrier('form_submissions', 'linked_record_table'), 'archive')
    ).toEqual([
      {
        sql: 'UPDATE system_form_submissions SET linked_record_table = NULL, linked_record_id = NULL WHERE linked_record_table = $1',
        params: ['archive'],
      },
    ])
    expect(carrierDropStatements('sqlite', carrier('form_submissions'), 'archive')).toEqual([
      { sql: 'DELETE FROM system_form_submissions WHERE table_name = $1', params: ['archive'] },
    ])
  })

  test('gives a signing request with no retention the drop time, and leaves a set one', () => {
    const [pg] = carrierDropStatements('postgres', carrier('signature_requests'), 'archive')
    expect(pg?.sql).toBe(
      'UPDATE system.signature_requests SET keep_until = now() WHERE table_name = $1 AND keep_until IS NULL'
    )
    expect(pg?.params).toEqual(['archive'])
    const [lite] = carrierDropStatements('sqlite', carrier('signature_requests'), 'archive')
    expect(lite?.sql).toContain(
      "SET keep_until = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
    )
    expect(lite?.sql).toContain('AND keep_until IS NULL')
  })

  test('keeps runs, their refs, AI activity, owed deliveries and run writes as they are', () => {
    for (const kept of [
      carrier('automation_run_refs'),
      carrier('ai_activity_logs', 'target_table'),
      carrier('webhook_outbox'),
      carrier('automation_run_writes'),
      carrier('ai_compute_status'),
    ]) {
      expect(carrierDropStatements('postgres', kept, 'archive')).toEqual([])
    }
  })
})

describe('deferredTriggerFlushStatements', () => {
  test('fires the grants table identity trigger now on PostgreSQL, then defers it again', () => {
    expect(
      deferredTriggerFlushStatements('postgres', carrier('user_access', 'table_slug'))
    ).toEqual([
      'SET CONSTRAINTS system.identity_stamp_system_user_access IMMEDIATE',
      'SET CONSTRAINTS system.identity_stamp_system_user_access DEFERRED',
    ])
  })

  test('issues nothing on SQLite, nor for a table with no deferred trigger', () => {
    expect(deferredTriggerFlushStatements('sqlite', carrier('user_access', 'table_slug'))).toEqual(
      []
    )
    expect(deferredTriggerFlushStatements('postgres', carrier('record_shares'))).toEqual([])
  })
})

describe('droppedTableIds', () => {
  const previous = {
    tables: [
      { id: 3, name: 'Archived Campaigns' },
      { id: 'catalog', name: 'ledger' },
      { id: 1, name: 'programmes' },
    ],
  }

  test('reads the id each dropped relation had, as text, through its sanitised and base name', () => {
    expect(droppedTableIds(['archived_campaigns', 'ledger_base'], [], previous)).toEqual([
      '3',
      'catalog',
    ])
  })

  test('leaves out an id the config still gives a table', () => {
    const kept = [{ id: 3, name: 'campaigns', fields: [] }] as never
    expect(droppedTableIds(['archived_campaigns'], kept, previous)).toEqual([])
  })

  test('finds nothing without a stored schema', () => {
    expect(droppedTableIds(['archived_campaigns'], [], undefined)).toEqual([])
  })
})

describe('systemTableListSql', () => {
  test('lists the system schema on PostgreSQL and the prefixed tables on SQLite', () => {
    expect(systemTableListSql('postgres')).toContain("table_schema = 'system'")
    expect(systemTableListSql('sqlite')).toContain("substr(name, 1, 7) = 'system_'")
  })
})
