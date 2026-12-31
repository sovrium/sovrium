/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readAiComputeStatusesWithValues } from './ai-compute-status-with-values'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import type { PortableDb } from './drizzle/db'

const database = () => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE articles (id INTEGER PRIMARY KEY, body TEXT, summary TEXT, mood TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_compute_status (app_id TEXT NOT NULL, table_name TEXT NOT NULL, record_id TEXT NOT NULL, field_name TEXT NOT NULL, status TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, error TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (app_id, table_name, record_id, field_name))'
  )
  sqlite.run(`INSERT INTO articles VALUES
    (1, 'Harbour traffic', 'AI refined: harbour', '{"label":"neutral"}'),
    (2, 'Ferry timetable', 'Ferry timetable', NULL),
    (3, 'Not on this page', 'x', NULL)`)
  sqlite.run(`INSERT INTO system_ai_compute_status VALUES
    ('news', 'articles', '1', 'summary', 'refined', 1, NULL, 0),
    ('news', 'articles', '1', 'mood', 'failed', 2, 'provider busy', 0),
    ('news', 'articles', '3', 'summary', 'refined', 1, NULL, 0),
    ('other', 'articles', '2', 'summary', 'refined', 1, NULL, 0)`)
  sqlite.run('ALTER TABLE system_ai_compute_status ADD COLUMN proposal TEXT')
  const client = makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb
  return client
}

describe('readAiComputeStatusesWithValues', () => {
  test("reads a page's statuses and its AI fields' current values in one statement", async () => {
    const read = await readAiComputeStatusesWithValues(database(), dialectOf('sqlite'), {
      appId: 'news',
      tableName: 'articles',
      recordIds: [1, 2],
      fieldNames: ['summary', 'mood'],
    })
    expect(Object.fromEntries(read.statuses)).toEqual({
      '1': {
        summary: { status: 'refined', attempt: 1 },
        mood: { status: 'failed', attempt: 2, error: 'provider busy' },
      },
    })
    expect(Object.fromEntries(read.values)).toEqual({
      '1': { summary: 'AI refined: harbour', mood: '{"label":"neutral"}' },
      '2': { summary: 'Ferry timetable', mood: null },
    })
  })

  test('reads nothing for an empty page', async () => {
    const read = await readAiComputeStatusesWithValues(database(), dialectOf('sqlite'), {
      appId: 'news',
      tableName: 'articles',
      recordIds: [],
      fieldNames: ['summary'],
    })
    expect(read.statuses.size + read.values.size).toBe(0)
  })
})
