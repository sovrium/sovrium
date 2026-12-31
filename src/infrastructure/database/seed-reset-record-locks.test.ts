/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { generateApprovalLockTriggers } from './generators/approval-lock-triggers'
import { cancelRequestsOnTable } from './seed-reset-record-locks'
import type { PortableDb } from './drizzle/db'

/** Contracts, one frozen by a waiting locking request, in memory. */
const frozenDesk = () => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, title TEXT)')
  sqlite.run(
    'CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT, error TEXT, resume_at INTEGER, resume_cursor TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER, next_reminder_at INTEGER)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_tables (request_id TEXT, position INTEGER, table_name TEXT, lock INTEGER, freezing INTEGER)'
  )
  sqlite.run("INSERT INTO contracts VALUES (1, 'Northwind'), (2, 'Globex')")
  sqlite.run("INSERT INTO system_automation_runs (id, status) VALUES ('r1', 'waiting-approval')")
  sqlite.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', 'contracts', '1', 1, NULL)"
  )
  generateApprovalLockTriggers('contracts', 'contracts', 'sqlite').forEach((statement) =>
    sqlite.run(statement)
  )
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  return { sqlite, database }
}

describe('cancelRequestsOnTable', () => {
  test('a table holding a frozen record empties, and its requests and runs are cancelled', async () => {
    const { sqlite, database } = frozenDesk()
    expect(() => sqlite.run('DELETE FROM contracts')).toThrow('record awaiting approval')
    await cancelRequestsOnTable(database, 'contracts')
    sqlite.run('DELETE FROM contracts')
    expect(sqlite.query('SELECT COUNT(*) AS n FROM contracts').get()).toEqual({ n: 0 })
    expect(sqlite.query('SELECT status FROM system_automation_approval_requests').get()).toEqual({
      status: 'cancelled',
    })
    expect(sqlite.query('SELECT status FROM system_automation_runs').get()).toEqual({
      status: 'cancelled',
    })
  })

  test('another table leaves the requests waiting', async () => {
    const { sqlite, database } = frozenDesk()
    await cancelRequestsOnTable(database, 'invoices')
    expect(sqlite.query('SELECT status FROM system_automation_approval_requests').get()).toEqual({
      status: 'pending',
    })
  })

  test('a table frozen whole empties, and the request naming it is cancelled with its run', async () => {
    const { sqlite, database } = frozenDesk()
    sqlite.run("INSERT INTO system_automation_runs (id, status) VALUES ('r2', 'waiting-approval')")
    sqlite.run(
      "INSERT INTO system_automation_approval_requests VALUES ('a2', 'r2', 'pending', NULL, NULL, 0, NULL)"
    )
    sqlite.run("INSERT INTO system_automation_approval_tables VALUES ('a2', 0, 'invoices', 1, 1)")
    await cancelRequestsOnTable(database, 'invoices')
    expect(
      sqlite.query("SELECT status FROM system_automation_approval_requests WHERE id = 'a2'").get()
    ).toEqual({ status: 'cancelled' })
    expect(sqlite.query("SELECT status FROM system_automation_runs WHERE id = 'r2'").get()).toEqual(
      { status: 'cancelled' }
    )
    expect(
      sqlite.query("SELECT status FROM system_automation_approval_requests WHERE id = 'a1'").get()
    ).toEqual({ status: 'pending' })
  })
})
