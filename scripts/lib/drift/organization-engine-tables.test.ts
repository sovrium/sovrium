/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { pgSchema, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { sqliteTable, text as sqliteText } from 'drizzle-orm/sqlite-core'
import {
  drizzleEngineTables,
  keyOfIdentifier,
  keyOfSqliteName,
  rawEngineTables,
  runTimeNamedFiles,
} from './organization-engine-tables'

const source = (text: string, path = 'src/infrastructure/probe.ts') => ({ path, text })

describe('naming an engine table one way on both databases', () => {
  test('the SQLite prefixes read as PostgreSQL schemas', () => {
    expect(keyOfSqliteName('system_automation_runs')).toBe('system.automation_runs')
    expect(keyOfSqliteName('auth_api_key')).toBe('auth.api_key')
    expect(keyOfSqliteName('system__admin_search_index')).toBe('system._admin_search_index')
    expect(keyOfSqliteName('_webhook_deliveries')).toBe('public._webhook_deliveries')
  })

  test('a quoted, qualified identifier loses its quotes only', () => {
    expect(keyOfIdentifier('"system"."user_access"')).toBe('system.user_access')
    expect(keyOfIdentifier('system_user_access')).toBe('system.user_access')
  })
})

describe('reading the Drizzle tables', () => {
  const parent = pgSchema('system').table('runs', { id: pgText('id').primaryKey() })
  const child = pgSchema('system').table('run_steps', {
    id: pgText('id').primaryKey(),
    runId: pgText('run_id').references(() => parent.id),
  })
  const mirror = sqliteTable('system_runs', { id: sqliteText('id').primaryKey() })

  test('gives each table its columns and what its foreign keys point at', () => {
    const tables = drizzleEngineTables({ parent, child, note: 'not a table' }, { mirror })
    expect(tables).toEqual([
      { key: 'system.runs', dialect: 'postgres', columns: ['id'], references: [] },
      {
        key: 'system.run_steps',
        dialect: 'postgres',
        columns: ['id', 'run_id'],
        references: ['system.runs'],
      },
      { key: 'system.runs', dialect: 'sqlite', columns: ['id'], references: [] },
    ])
  })

  test('a table outside a schema is public', () => {
    const loose = pgTable('loose', { id: pgText('id') })
    expect(drizzleEngineTables({ loose }, {})[0]?.key).toBe('public.loose')
  })
})

describe('reading the raw statements', () => {
  test('a literal name gives its table, its database and its columns', () => {
    const [qualified, bare] = rawEngineTables([
      source(
        [
          'const PG = `',
          'CREATE TABLE IF NOT EXISTS "system"."notes" (',
          '  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),',
          '  "record_id" TEXT NOT NULL,',
          '  CONSTRAINT one UNIQUE ("record_id")',
          ')',
          '`',
          'const LITE = `',
          'CREATE TABLE IF NOT EXISTS system_notes (',
          '  id TEXT PRIMARY KEY,',
          "  at INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)",
          ')',
          '`',
        ].join('\n')
      ),
    ])
    expect(qualified).toEqual({
      key: 'system.notes',
      dialect: 'postgres',
      columns: ['id', 'record_id'],
      references: [],
    })
    expect(bare).toEqual({
      key: 'system.notes',
      dialect: 'sqlite',
      columns: ['id', 'at'],
      references: [],
    })
  })

  test('a name built at run time is reported by file, never guessed', () => {
    const built = source('`CREATE TABLE IF NOT EXISTS ${name} (\n  id TEXT\n)`', 'src/b.ts')
    const quoted = source('`CREATE VIRTUAL TABLE IF NOT EXISTS "${fts}" USING fts5(`', 'src/a.ts')
    const literal = source('`CREATE TABLE IF NOT EXISTS system_x (\n  id TEXT\n)`', 'src/c.ts')
    expect(rawEngineTables([built, quoted])).toEqual([])
    expect(runTimeNamedFiles([built, quoted, literal])).toEqual(['src/a.ts', 'src/b.ts'])
  })
})
