/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { dialectOf } from './drizzle/layer'
import { makeSerializedSqliteClient } from './drizzle/sqlite-serialized-client'
import { pruneTemplateRuns, templateRunPruneStatement } from './template-run-retention'
import type { PortableDb } from './drizzle/db'

const NOW = new Date('2026-11-12T12:00:00Z')
const DAY_MS = 86_400_000

/** A ledger with a row 31 days old and one 29 days old. */
const ledger = (): SqliteDatabase => {
  const sqlite = new SqliteDatabase(':memory:')
  sqlite.run(
    'CREATE TABLE system_template_runs (table_name TEXT, template_name TEXT, scheduled_at INTEGER, record_id TEXT)'
  )
  sqlite.run(
    `INSERT INTO system_template_runs VALUES ('tickets', 'weekly', ${NOW.getTime() - 31 * DAY_MS}, '1'), ('tickets', 'weekly', ${NOW.getTime() - 29 * DAY_MS}, '2')`
  )
  return sqlite
}

const serverOf = (sqlite: SqliteDatabase) => ({
  client: makeSerializedSqliteClient(sqlite, {
    logQuery: () => undefined,
  }) as unknown as PortableDb,
  dialect: dialectOf('sqlite'),
})

describe('pruneTemplateRuns', () => {
  test('a ledger row older than 30 days is deleted, a younger one is kept', async () => {
    const sqlite = ledger()
    expect(await pruneTemplateRuns(serverOf(sqlite), NOW)).toBe(1)
    expect(sqlite.query('SELECT record_id FROM system_template_runs').all()).toEqual([
      { record_id: '2' },
    ])
  })

  test('a failure is answered as none deleted, never thrown', async () => {
    const sqlite = new SqliteDatabase(':memory:')
    expect(await pruneTemplateRuns(serverOf(sqlite), NOW)).toBe(0)
  })

  test('PostgreSQL compares the instant, bound as a parameter', () => {
    const query = new PgDialect().sqlToQuery(templateRunPruneStatement('postgres', 0))
    expect(query.sql).toBe(
      'DELETE FROM "system"."template_runs" WHERE "scheduled_at" < $1::timestamptz RETURNING 1 AS gone'
    )
    expect(query.params).toEqual(['1970-01-01T00:00:00.000Z'])
  })
})
