/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { pruneUndeclaredAiStatuses, undeclaredAiStatusDelete } from './ai-status-prune'
import type { Table } from '@/domain/models/app/tables'

const articles = {
  id: 1,
  name: 'articles',
  fields: [
    { id: 1, name: 'body', type: 'long-text' },
    { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
  ],
} as unknown as Table

const statusDb = (): Database => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE system_ai_compute_status (
    app_id TEXT, table_name TEXT, record_id TEXT, field_name TEXT, status TEXT,
    PRIMARY KEY (app_id, table_name, record_id, field_name))`)
  const rows = [
    ['test-app', 'articles', '1', 'summary'],
    ['test-app', 'articles', '1', 'headline'],
    ['test-app', 'dropped', '1', 'summary'],
    ['other-app', 'dropped', '1', 'summary'],
  ]
  for (const row of rows) {
    db.run(`INSERT INTO system_ai_compute_status VALUES (?, ?, ?, ?, 'refined')`, row)
  }
  return db
}

const left = (db: Database): string[] =>
  db
    .query('SELECT app_id, table_name, field_name FROM system_ai_compute_status ORDER BY 1, 2, 3')
    .all()
    .map((row) => Object.values(row as Record<string, string>).join('/'))

describe('pruneUndeclaredAiStatuses', () => {
  test("deletes the app's statuses of undeclared fields and tables, and every other app's", async () => {
    const db = statusDb()
    await Effect.runPromise(
      pruneUndeclaredAiStatuses(sqliteTransactionLike(db), 'test-app', [articles])
    )
    expect(left(db)).toEqual(['test-app/articles/summary'])
    db.close()
  })

  test('deletes every status of an app that declares no AI field', async () => {
    const db = statusDb()
    await Effect.runPromise(pruneUndeclaredAiStatuses(sqliteTransactionLike(db), 'test-app', []))
    expect(left(db)).toEqual([])
    db.close()
  })

  test("a renamed app keeps only its current name's statuses of a declared field", async () => {
    const db = new Database(':memory:')
    db.run(`CREATE TABLE system_ai_compute_status (
      app_id TEXT, table_name TEXT, record_id TEXT, field_name TEXT, status TEXT,
      PRIMARY KEY (app_id, table_name, record_id, field_name))`)
    for (const row of [
      ['crm', 'articles', '1', 'summary'],
      ['crm', 'articles', '2', 'summary'],
      ['crm2', 'articles', '3', 'summary'],
    ]) {
      db.run(`INSERT INTO system_ai_compute_status VALUES (?, ?, ?, ?, 'refined')`, row)
    }
    await Effect.runPromise(
      pruneUndeclaredAiStatuses(sqliteTransactionLike(db), 'crm2', [articles])
    )
    expect(left(db)).toEqual(['crm2/articles/summary'])
    await Effect.runPromise(pruneUndeclaredAiStatuses(sqliteTransactionLike(db), 'crm2', []))
    expect(left(db)).toEqual([])
    db.close()
  })

  test('binds every name, on PostgreSQL too', () => {
    const { sql, params } = undeclaredAiStatusDelete('postgres', "it's", [articles])
    expect(sql).toContain('system.ai_compute_status')
    expect(sql).not.toContain("it's")
    expect(sql).not.toContain('articles')
    expect(params).toEqual(["it's", 'articles', 'summary'])
  })
})
