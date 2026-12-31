/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { asEngineWrite, markUpkeep } from './engine-write'
import { generateSqliteFormulaTriggers } from './formula/formula-trigger-generators'
import { generateApprovalLockTriggers } from './generators/approval-lock-triggers'
import { executeRawOn } from './sql/dialect-execute'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'
import type { Fields } from '@/domain/models/app/tables/fields'

const stampFields = [
  { id: 1, name: 'title', type: 'single-line-text' },
  { id: 2, name: 'stamp', type: 'formula', formula: 'CURRENT_DATE', resultType: 'date' },
] as unknown as readonly Fields[number][]

/** A table named like the lock, with a formula's triggers, its own lock, and a frozen record. */
const database = () => {
  const sqlite = new Database(':memory:')
  sqlite.run('CREATE TABLE system_automation_runs (id TEXT PRIMARY KEY, status TEXT)')
  sqlite.run(
    'CREATE TABLE system_automation_approval_requests (id TEXT, run_id TEXT, status TEXT, record_table TEXT, record_id TEXT, record_lock INTEGER)'
  )
  sqlite.run("INSERT INTO system_automation_runs VALUES ('r1', 'waiting-approval')")
  sqlite.run(
    "INSERT INTO system_automation_approval_requests VALUES ('a1', 'r1', 'pending', 'approval_locks', '1', 1)"
  )
  sqlite.run('CREATE TABLE approval_locks (id INTEGER PRIMARY KEY, title TEXT, stamp TEXT)')
  generateSqliteFormulaTriggers('approval_locks', stampFields).forEach((s) => sqlite.run(s))
  sqlite.run("INSERT INTO approval_locks (id, title) VALUES (1, 'Northwind')")
  generateApprovalLockTriggers('approval_locks', 'approval_locks', 'sqlite').forEach((s) =>
    sqlite.run(s)
  )
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { sqlite, client }
}

const triggersOf = (sqlite: Database) =>
  (
    sqlite
      .query("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .all() as {
      name: string
      sql: string
    }[]
  ).map((row) => `${row.name}|${row.sql}`)

const engineWrite = (client: PortableDb, failAfter = false) =>
  Effect.runPromise(
    withPromiseTransaction(
      client,
      (tx) =>
        asEngineWrite('sqlite', tx, 'approval_locks', async () => {
          const rows = await executeRawOn(
            'sqlite',
            tx,
            sql`UPDATE approval_locks SET title = 'Northwind Ltd' WHERE id = 1 RETURNING id`
          )
          if (failAfter) throw new Error('the write-back failed')
          return rows
        }),
      (cause) => cause
    ).pipe(Effect.result)
  )

describe('asEngineWrite (sqlite)', () => {
  test('writes a frozen record and puts back the lock, leaving every other trigger as it was', async () => {
    const { sqlite, client } = database()
    const before = triggersOf(sqlite)
    expect(before).toHaveLength(4)
    await engineWrite(client)
    expect(sqlite.query('SELECT title FROM approval_locks WHERE id = 1').get()).toEqual({
      title: 'Northwind Ltd',
    })
    expect(triggersOf(sqlite)).toEqual(before)
    expect(() => sqlite.run("UPDATE approval_locks SET title = 'x' WHERE id = 1")).toThrow(
      'record awaiting approval'
    )
  })

  test('a failed write takes nothing with it: the triggers are all back', async () => {
    const { sqlite, client } = database()
    const before = triggersOf(sqlite)
    await engineWrite(client, true)
    expect(sqlite.query('SELECT title FROM approval_locks WHERE id = 1').get()).toEqual({
      title: 'Northwind',
    })
    expect(triggersOf(sqlite)).toEqual(before)
  })
})

/** A runner keeping every statement it is handed, on either dialect. */
const recordingRunner = () => {
  const statements: SQL[] = []
  const keep = async (statement: Readonly<SQL>) => {
    statements.push(statement as SQL)
    return []
  }
  return { statements, runner: { execute: keep, all: keep } }
}

describe('markUpkeep', () => {
  test('sets the upkeep marker alone, for the transaction, on PostgreSQL', async () => {
    const { statements, runner } = recordingRunner()
    await markUpkeep('postgres', runner)
    const compiled = statements.map((statement) => new PgDialect().sqlToQuery(statement))
    expect(compiled).toHaveLength(1)
    expect(compiled[0]?.sql).toBe("SELECT set_config($1, 'on', true)")
    expect(compiled[0]?.params).toEqual(['sovrium.upkeep'])
  })

  test('runs nothing on SQLite, which runs no declared trigger', async () => {
    const { statements, runner } = recordingRunner()
    await markUpkeep('sqlite', runner)
    expect(statements).toEqual([])
  })
})
