/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  FORGET_SLICE,
  forgetAiComputeStatuses,
  recordAiComputeMarks,
  recordRefinedStatus,
} from './ai-compute-status-sql'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { withPromiseTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'

const STATUS_TABLE =
  'CREATE TABLE system_ai_compute_status (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, error TEXT, proposal TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (app_id, table_name, record_id, field_name))'

const key = {
  appId: 'newsroom',
  tableName: 'articles',
  recordId: '7',
  fieldName: 'summary',
  status: 'pending' as const,
}

/** The runtime SQLite client, whose transactions are atomic, over an in-memory status table. */
const database = () => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run(STATUS_TABLE)
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return { sqlite, client }
}

const rows = (sqlite: SqliteDatabase) =>
  sqlite
    .query('SELECT field_name, status, attempt, error FROM system_ai_compute_status ORDER BY 1')
    .all()

/** Run `body` as a record write's transaction does. */
const inWrite = <T>(client: PortableDb, body: (tx: never) => Promise<T>) =>
  Effect.runPromiseExit(
    withPromiseTransaction(
      client,
      (tx) => body(tx as never),
      (cause) => cause
    )
  )

describe('the AI-field status writes of a record write’s transaction', () => {
  test('a mark makes a refined field pending, keeps its attempts and clears its error', async () => {
    const { sqlite, client } = database()
    await inWrite(client, (tx) => recordRefinedStatus(tx, dialectOf('sqlite'), key, 3))
    sqlite.run("UPDATE system_ai_compute_status SET error = 'old'")
    await inWrite(client, (tx) => recordAiComputeMarks(tx, dialectOf('sqlite'), [key]))
    expect(rows(sqlite)).toEqual([
      { field_name: 'summary', status: 'pending', attempt: 3, error: null },
    ])
  })

  test('a person’s value is recorded skipped, beside a field the same write marks pending', async () => {
    const { sqlite, client } = database()
    await inWrite(client, (tx) =>
      recordAiComputeMarks(tx, dialectOf('sqlite'), [
        { ...key, fieldName: 'headline' },
        { ...key, status: 'skipped' },
      ])
    )
    expect(rows(sqlite)).toEqual([
      { field_name: 'headline', status: 'pending', attempt: 0, error: null },
      { field_name: 'summary', status: 'skipped', attempt: 0, error: null },
    ])
  })

  test('a mark is rolled back with the write that made it', async () => {
    const { sqlite, client } = database()
    const exit = await inWrite(client, async (tx) => {
      await recordAiComputeMarks(tx, dialectOf('sqlite'), [key])
      throw new Error('the record write failed')
    })
    expect(exit._tag).toBe('Failure')
    expect(rows(sqlite)).toEqual([])
  })
})

/** The scope a delete of `articles` in the `newsroom` app forgets statuses in. */
const articles = { appId: 'newsroom', tableName: 'articles' }

describe('forgetAiComputeStatuses', () => {
  test('deletes the statuses of the records removed for good, and only theirs', async () => {
    const { sqlite, client } = database()
    const dialect = dialectOf('sqlite')
    await inWrite(client, (tx) =>
      recordAiComputeMarks(tx, dialect, [
        key,
        { ...key, fieldName: 'headline' },
        { ...key, recordId: '8' },
        { ...key, tableName: 'notes' },
      ])
    )
    await inWrite(client, (tx) => forgetAiComputeStatuses(tx, dialect, articles, [7]))
    expect(
      sqlite.query('SELECT table_name, record_id FROM system_ai_compute_status ORDER BY 1, 2').all()
    ).toEqual([
      { table_name: 'articles', record_id: '8' },
      { table_name: 'notes', record_id: '7' },
    ])
  })

  test('forgets more records than one statement binds, as an erasure of a prolific author does', async () => {
    const { sqlite, client } = database()
    const dialect = dialectOf('sqlite')
    const ids = Array.from({ length: FORGET_SLICE * 2 + 3 }, (_, i) => i + 1)
    await inWrite(client, (tx) =>
      recordAiComputeMarks(
        tx,
        dialect,
        [...ids, 99_999].map((id) => ({ ...key, recordId: String(id) }))
      )
    )
    await inWrite(client, (tx) => forgetAiComputeStatuses(tx, dialect, articles, ids))
    expect(sqlite.query('SELECT record_id FROM system_ai_compute_status').all()).toEqual([
      { record_id: '99999' },
    ])
  })

  test('issues nothing when no record was removed', async () => {
    const { sqlite, client } = database()
    await inWrite(client, (tx) => recordAiComputeMarks(tx, dialectOf('sqlite'), [key]))
    await inWrite(client, (tx) => forgetAiComputeStatuses(tx, dialectOf('sqlite'), articles, []))
    expect(rows(sqlite)).toHaveLength(1)
  })

  test('keys the delete on the app, so it reads the status table through its index', async () => {
    const statements: { readonly query: string; readonly params: readonly unknown[] }[] = []
    const sqlite = new SqliteDatabase(':memory:')
    sqlite.run(STATUS_TABLE)
    const client = makeSerializedSqliteClient(sqlite, {
      logQuery: (query: string, params: unknown[]) => {
        statements.push({ query, params })
      },
    }) as unknown as PortableDb
    const dialect = dialectOf('sqlite')
    await inWrite(client, (tx) =>
      recordAiComputeMarks(tx, dialect, [key, { ...key, appId: 'other' }])
    )
    await inWrite(client, (tx) => forgetAiComputeStatuses(tx, dialect, articles, [7]))
    const forget = statements.find((statement) => statement.query.includes('DELETE'))
    expect(forget?.query).toMatch(/WHERE app_id = \? AND table_name = \?/)
    expect(forget?.params).toEqual(['newsroom', 'articles', '7'])
    const plan = sqlite
      .query(`EXPLAIN QUERY PLAN ${forget?.query ?? ''}`)
      .all(...((forget?.params ?? []) as string[]))
      .map((row) => (row as { readonly detail: string }).detail)
    expect(plan.join(' ')).toMatch(/SEARCH system_ai_compute_status USING INDEX/)
    // Another app's status under the same table name and id is not this app's to forget.
    expect(sqlite.query('SELECT app_id FROM system_ai_compute_status').all()).toEqual([
      { app_id: 'other' },
    ])
  })
})

const proposalRow = (sqlite: SqliteDatabase, proposal: string, status = 'proposed') =>
  sqlite.run(
    `INSERT INTO system_ai_compute_status VALUES ('newsroom', 'articles', '7', 'summary', '${status}', 1, NULL, '${proposal}', 0)`
  )
const stored = (sqlite: SqliteDatabase) =>
  sqlite.query('SELECT status, proposal FROM system_ai_compute_status').all()

describe('a mark accepting a reviewed field’s proposal', () => {
  const accepting = { ...key, status: 'refined' as const, heldProposal: 'A' }

  test('turns the field refined while the proposal it names still waits, and reports it', async () => {
    const { sqlite, client } = database()
    proposalRow(sqlite, 'A')
    const exit = await inWrite(client, (tx) =>
      recordAiComputeMarks(tx, dialectOf('sqlite'), [accepting])
    )
    expect(stored(sqlite)).toEqual([{ status: 'refined', proposal: null }])
    expect(exit._tag === 'Success' ? exit.value.map((mark) => mark.fieldName) : []).toEqual([
      'summary',
    ])
  })

  test('another proposal waiting in its place: the field reads skipped, and nothing turned', async () => {
    const { sqlite, client } = database()
    proposalRow(sqlite, 'B')
    const exit = await inWrite(client, (tx) =>
      recordAiComputeMarks(tx, dialectOf('sqlite'), [accepting])
    )
    expect(stored(sqlite)).toEqual([{ status: 'skipped', proposal: null }])
    expect(exit._tag === 'Success' ? exit.value : ['failed']).toEqual([])
  })
})
