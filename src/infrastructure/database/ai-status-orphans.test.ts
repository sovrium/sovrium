/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import {
  declaresAiFields,
  orphanAiStatusDeletes,
  orphanTranslationMemoryDeletes,
  sweepOrphanAiStatuses,
  sweepOrphanAiStatusesOn,
} from './ai-status-orphans'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { sqliteTransactionLike } from './sql/dialect-ddl'
import type { PortableDb } from './drizzle/db'
import type { App } from '@/domain/models/app'

const app = {
  name: 'harbour',
  tables: [
    {
      id: 1,
      name: 'Articles',
      fields: [
        { id: 1, name: 'body', type: 'long-text' },
        { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'] },
      ],
    },
    { id: 2, name: 'notes', fields: [{ id: 1, name: 'text', type: 'single-line-text' }] },
  ],
} as unknown as App

/** Articles 1 (live) and 2 (in the trash); statuses for 1, 2 and 3 (gone), another app's and another table's. */
const harbour = (): SqliteDatabase => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE articles (id INTEGER PRIMARY KEY, body TEXT, deleted_at TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_compute_status (app_id TEXT, table_name TEXT, record_id TEXT, field_name TEXT, status TEXT)'
  )
  sqlite.run("INSERT INTO articles VALUES (1, 'Fees.', NULL), (2, 'Berths.', '2026-11-12')")
  sqlite.run(`INSERT INTO system_ai_compute_status VALUES
    ('harbour', 'Articles', '1', 'summary', 'refined'),
    ('harbour', 'Articles', '2', 'summary', 'refined'),
    ('harbour', 'Articles', '3', 'summary', 'refined'),
    ('ferry', 'Articles', '3', 'summary', 'refined'),
    ('harbour', 'notes', '3', 'summary', 'refined')`)
  return sqlite
}

const remaining = (sqlite: SqliteDatabase) =>
  sqlite
    .query('SELECT app_id, table_name, record_id FROM system_ai_compute_status ORDER BY 1, 2, 3')
    .all()

const expected = [
  { app_id: 'ferry', table_name: 'Articles', record_id: '3' },
  { app_id: 'harbour', table_name: 'Articles', record_id: '1' },
  { app_id: 'harbour', table_name: 'Articles', record_id: '2' },
  { app_id: 'harbour', table_name: 'notes', record_id: '3' },
]

describe('the statuses of records removed outside the engine are swept', () => {
  test('at start: a gone record loses its status; a live one and one in the trash keep theirs', async () => {
    const sqlite = harbour()
    await Effect.runPromise(
      sweepOrphanAiStatuses(sqliteTransactionLike(sqlite), app.name, app.tables ?? [])
    )
    expect(remaining(sqlite)).toEqual(expected)
  })

  test('daily: the same statement, on the server database', async () => {
    const sqlite = harbour()
    const client = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
    await sweepOrphanAiStatusesOn(
      { client: client as unknown as PortableDb, dialect: dialectOf('sqlite') },
      app
    )
    expect(remaining(sqlite)).toEqual(expected)
  })

  test('one bound statement per table holding an AI field, its values never spliced', () => {
    const statements = orphanAiStatusDeletes('postgres', 'harbour', app.tables ?? [])
    expect(statements).toHaveLength(1)
    const query = new PgDialect().sqlToQuery(statements[0]!)
    expect(query.params).toEqual(['harbour', 'Articles'])
    expect(query.sql).toContain('FROM system.ai_compute_status AS s')
    expect(query.sql).toContain('FROM "articles" AS r WHERE CAST(r.id AS TEXT) = s.record_id')
  })

  test('an app without an AI field has nothing to sweep', () => {
    expect(declaresAiFields(app)).toBe(true)
    expect(declaresAiFields({ ...app, tables: [app.tables![1]!] } as App)).toBe(false)
  })
})

/** Products 1 (live) and 2 (in the trash), with a translatable name; memory for 1, 2 and 3 (gone). */
const catalogue = {
  name: 'atelier',
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', translatable: true }],
    },
  ],
} as unknown as App

const catalogueDb = (): SqliteDatabase => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run('CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, deleted_at TEXT)')
  sqlite.run(
    'CREATE TABLE system_ai_compute_status (app_id TEXT, table_name TEXT, record_id TEXT, field_name TEXT, status TEXT)'
  )
  sqlite.run(
    'CREATE TABLE system_record_translations (table_name TEXT, record_id TEXT, field_name TEXT, language TEXT, source_hash TEXT, settings_hash TEXT, value_hash TEXT)'
  )
  sqlite.run(
    `INSERT INTO products VALUES (1, '{"en":"Shirt"}', NULL), (2, '{"en":"Apron"}', '2026-11-12')`
  )
  sqlite.run(`INSERT INTO system_record_translations VALUES
    ('products', '1', 'name', 'fr', 's', 'p', 'v'),
    ('products', '2', 'name', 'fr', 's', 'p', 'v'),
    ('products', '3', 'name', 'fr', 's', 'p', 'v')`)
  return sqlite
}

const memoryLeft = (sqlite: SqliteDatabase) =>
  sqlite
    .query('SELECT record_id FROM system_record_translations ORDER BY 1')
    .all()
    .map((row) => (row as { readonly record_id: string }).record_id)

describe('the translation memory of records removed outside the engine is swept', () => {
  test('at start: a gone record loses its memory; a live one and one in the trash keep theirs', async () => {
    const sqlite = catalogueDb()
    await Effect.runPromise(
      sweepOrphanAiStatuses(sqliteTransactionLike(sqlite), catalogue.name, catalogue.tables ?? [])
    )
    expect(memoryLeft(sqlite)).toEqual(['1', '2'])
  })

  test('daily: the same statement, on the server database', async () => {
    const sqlite = catalogueDb()
    const client = makeSerializedSqliteClient(sqlite, { logQuery: () => undefined })
    await sweepOrphanAiStatusesOn(
      { client: client as unknown as PortableDb, dialect: dialectOf('sqlite') },
      catalogue
    )
    expect(memoryLeft(sqlite)).toEqual(['1', '2'])
  })

  test('one bound statement per table holding a translatable field, keyed by no app name', () => {
    const statements = orphanTranslationMemoryDeletes('postgres', catalogue.tables ?? [])
    expect(statements).toHaveLength(1)
    const query = new PgDialect().sqlToQuery(statements[0]!)
    expect(query.params).toEqual(['products'])
    expect(query.sql).toContain('FROM system.record_translations AS m')
    expect(query.sql).not.toContain('app_id')
  })

  test('an app with a translatable field is swept', () => {
    expect(declaresAiFields(catalogue)).toBe(true)
  })
})
