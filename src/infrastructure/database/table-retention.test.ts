/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, spyOn, test } from 'bun:test'
import { type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { dialectOf, type DatabaseService } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { generateApprovalLockTriggers } from './generators/approval-lock-triggers'
import { purgeExpiredTableRows } from './table-retention'
import type { PortableDb } from './drizzle/db'
import type { App } from '@/domain/models/app'

const NOW = new Date('2026-11-12T12:00:00Z')

/** `budget_lines`, its rows older than 30 days deleted. */
const APP = {
  name: 'office',
  tables: [
    {
      id: 1,
      name: 'budget_lines',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        { id: 2, name: 'created_at', type: 'datetime' },
      ],
      retention: { field: 'created_at', days: 30 },
    },
  ],
} as unknown as App

const STATUS_TABLE =
  'CREATE TABLE system_ai_compute_status (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, error TEXT, proposal TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (app_id, table_name, record_id, field_name))'

/** The translation step's memory, which a swept record takes with it. */
const TRANSLATIONS_TABLE =
  'CREATE TABLE system_record_translations (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, language TEXT NOT NULL, source_hash TEXT NOT NULL, settings_hash TEXT NOT NULL, value_hash TEXT NOT NULL, PRIMARY KEY (app_id, table_name, record_id, field_name, language))'

/** The activity entries, whose values a swept record takes with it. */
const ACTIVITY_TABLE =
  'CREATE TABLE system_activity_logs (id TEXT PRIMARY KEY, action TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, changes TEXT)'

/** The MCP tool-call ledger and the records its calls touched, cleared with a swept record. */
const LEDGER_TABLES = [
  'CREATE TABLE system_ai_tool_calls (id TEXT PRIMARY KEY, input TEXT, output TEXT)',
  'CREATE TABLE system_ai_tool_call_records (call_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL)',
]

/** The private links of bookings, which a swept record takes with it. */
const BOOKING_LINKS_TABLE =
  'CREATE TABLE system_booking_links (digest TEXT PRIMARY KEY, form_name TEXT NOT NULL, question TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, language TEXT, moves INTEGER NOT NULL DEFAULT 0, starts_at INTEGER NOT NULL, created_at INTEGER NOT NULL)'

/** The comments and the rows of their files, which a swept record takes with it. */
const COMMENT_TABLES = [
  'CREATE TABLE system_record_comments (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, record_id TEXT NOT NULL)',
  'CREATE TABLE system_record_comment_attachments (id TEXT PRIMARY KEY, comment_id TEXT NOT NULL, storage_key TEXT NOT NULL)',
]

/**
 * `budget_lines` frozen whole by a waiting request (`a1`), its record 1 also
 * locked by a record request (`a2`): two rows past the window, one inside.
 */
const frozenBudget = (options: { readonly statusTable: boolean } = { statusTable: true }) => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE budget_lines (id INTEGER PRIMARY KEY, label TEXT, created_at TEXT)')
  sqlite.run(
    "INSERT INTO budget_lines VALUES (1, 'Rent', '2026-01-05T09:00:00Z'), (2, 'Travel', '2026-02-10T09:00:00Z'), (3, 'Food', '2026-11-10T09:00:00Z')"
  )
  sqlite.run(
    'CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT, error TEXT, resume_at INTEGER, resume_cursor TEXT)'
  )
  // The record templates' repeat ledger, which the sweep prunes too.
  sqlite.run(
    'CREATE TABLE system_template_runs (table_name TEXT, template_name TEXT, scheduled_at INTEGER, record_id TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER, next_reminder_at INTEGER)'
  )
  sqlite.run(
    'CREATE TABLE system_automation_approval_tables (request_id TEXT, position INTEGER, table_name TEXT, lock INTEGER, freezing INTEGER)'
  )
  if (options.statusTable) sqlite.run(STATUS_TABLE)
  sqlite.run(TRANSLATIONS_TABLE)
  sqlite.run(BOOKING_LINKS_TABLE)
  sqlite.run(ACTIVITY_TABLE)
  LEDGER_TABLES.forEach((statement) => sqlite.run(statement))
  COMMENT_TABLES.forEach((statement) => sqlite.run(statement))
  sqlite.run(
    "INSERT INTO system_automation_runs (id, status) VALUES ('r1', 'waiting-approval'), ('r2', 'waiting-approval')"
  )
  sqlite.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', NULL, NULL, 0, NULL), ('a2', 'r2', 'pending', 'budget_lines', '1', 1, NULL)"
  )
  sqlite.run("INSERT INTO system_automation_approval_tables VALUES ('a1', 0, 'budget_lines', 1, 1)")
  generateApprovalLockTriggers('budget_lines', 'budget_lines', 'sqlite', {
    record: true,
    table: true,
  }).forEach((statement) => sqlite.run(statement))
  const database: DatabaseService = {
    client: makeSerializedSqliteClient(sqlite, {
      logQuery: () => undefined,
    }) as unknown as PortableDb,
    dialect: dialectOf('sqlite'),
  }
  return { sqlite, database }
}

const triggersOf = (sqlite: SqliteDatabase) =>
  sqlite.query("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all()

const idsOf = (sqlite: SqliteDatabase) =>
  (sqlite.query('SELECT id FROM budget_lines ORDER BY id').all() as { id: number }[]).map(
    (row) => row.id
  )

const statusesOf = (sqlite: SqliteDatabase, table: string) =>
  sqlite.query(`SELECT id, status FROM ${table} ORDER BY id`).all()

/** What the sweep writes to the process streams while `run` runs. */
const logged = async (run: () => Promise<unknown>): Promise<string> => {
  const chunks: string[] = []
  const capture = (chunk: unknown): boolean => {
    chunks.push(String(chunk))
    return true
  }
  const spies = [
    spyOn(process.stdout, 'write').mockImplementation(capture as never),
    spyOn(process.stderr, 'write').mockImplementation(capture as never),
  ]
  try {
    await run()
  } finally {
    spies.forEach((spy) => spy.mockRestore())
  }
  return chunks.join('')
}

describe('purgeExpiredTableRows through an approval freeze, SQLite', () => {
  test('the rows past the window go, the one inside stays, and the table request keeps waiting', async () => {
    const { sqlite, database } = frozenBudget()
    const before = triggersOf(sqlite)
    expect(() => sqlite.run('DELETE FROM budget_lines WHERE id = 3')).toThrow('awaiting approval')
    const log = await logged(() => purgeExpiredTableRows(database, APP, NOW))
    expect(idsOf(sqlite)).toEqual([3])
    expect(log).toContain('budget_lines: deleted 2 row(s)')
    expect(log).not.toContain('kept')
    // The table freeze keeps waiting; the record request on a removed record ends with its run.
    expect(statusesOf(sqlite, 'system_automation_approval_requests')).toEqual([
      { id: 'a1', status: 'pending' },
      { id: 'a2', status: 'cancelled' },
    ])
    expect(statusesOf(sqlite, 'system_automation_runs')).toEqual([
      { id: 'r1', status: 'waiting-approval' },
      { id: 'r2', status: 'cancelled' },
    ])
    // The lock is back as it was: a person's write is still refused.
    expect(triggersOf(sqlite)).toEqual(before)
    expect(() => sqlite.run('DELETE FROM budget_lines WHERE id = 3')).toThrow('awaiting approval')
  })

  test('a sweep transaction failing midway rolls back whole and leaves the lock installed', async () => {
    // No status table: the statement after the DELETE fails inside the transaction.
    const { sqlite, database } = frozenBudget({ statusTable: false })
    const before = triggersOf(sqlite)
    await purgeExpiredTableRows(database, APP, NOW)
    expect(idsOf(sqlite)).toEqual([1, 2, 3])
    expect(triggersOf(sqlite)).toEqual(before)
    expect(statusesOf(sqlite, 'system_automation_approval_requests')).toEqual([
      { id: 'a1', status: 'pending' },
      { id: 'a2', status: 'pending' },
    ])
    expect(() => sqlite.run("INSERT INTO budget_lines (label) VALUES ('Fuel')")).toThrow(
      'awaiting approval'
    )
  })
})

describe('purgeExpiredTableRows through an approval freeze, PostgreSQL', () => {
  test('the delete runs in the READ WRITE transaction that sets the engine-write mark first', async () => {
    const pg = new PgDialect()
    const statements: {
      readonly sql: string
      readonly params: readonly unknown[]
      readonly tx: boolean
    }[] = []
    const runner = (tx: boolean) => ({
      execute: async (query: SQL) => {
        const compiled = pg.sqlToQuery(query)
        const text = compiled.sql.replaceAll(/\s+/g, ' ')
        statements.push({ sql: text, params: compiled.params, tx })
        if (text.startsWith('SELECT "id" AS id FROM "budget_lines"'))
          return statements.filter((one) => one.sql.startsWith('DELETE FROM "budget_lines"'))
            .length === 0
            ? [{ id: 1 }, { id: 2 }]
            : []
        if (text.startsWith('DELETE FROM "budget_lines"')) return [{ id: 1 }, { id: 2 }]
        return []
      },
    })
    const client = {
      ...runner(false),
      transaction: async <T>(body: (tx: unknown) => Promise<T>): Promise<T> => body(runner(true)),
    }
    const database = { client, dialect: dialectOf('postgres') } as unknown as DatabaseService
    const log = await logged(() => purgeExpiredTableRows(database, APP, NOW))
    expect(log).toContain('budget_lines: deleted 2 row(s)')
    const inTransaction = statements.filter((one) => one.tx).map((one) => one.sql)
    expect(inTransaction[0]).toBe('SET TRANSACTION READ WRITE')
    expect(inTransaction[1]).toContain("set_config($1, 'on', true)")
    // The records the database deletes with the swept rows are read before they go.
    expect(inTransaction[2]).toContain('FROM pg_constraint con')
    expect(inTransaction[3]).toStartWith('DELETE FROM "budget_lines"')
    // The mark is never set outside the sweep's own transaction.
    expect(statements.filter((one) => !one.tx && one.sql.includes('set_config'))).toEqual([])
    // The values the swept records' activity entries held go in the same transaction.
    const blanked = statements.filter((one) => one.sql.startsWith('UPDATE system."activity_logs"'))
    expect(blanked.map((one) => one.tx)).toEqual([true])
    // So do the input and output of the MCP ledger calls that touched them.
    const cleared = statements.filter((one) => one.sql.startsWith('UPDATE system."ai_tool_calls"'))
    expect(cleared.map((one) => one.tx)).toEqual([true])
    const cancels = statements.filter(
      (one) =>
        one.sql.startsWith('UPDATE') &&
        !one.sql.includes('activity_logs') &&
        !one.sql.startsWith('UPDATE system."ai_tool_calls"')
    )
    expect(cancels.map((one) => one.sql.split(' SET ')[0])).toEqual([
      'UPDATE system."automation_runs"',
      'UPDATE system."automation_approval_requests"',
    ])
    expect(cancels.every((one) => one.tx)).toBe(true)
    expect(cancels[1]?.params).toEqual(['cancelled', 'budget_lines', '1', '2', 'pending'])
    expect(statements.some((one) => one.sql.includes('automation_approval_tables'))).toBe(false)
  })
})
