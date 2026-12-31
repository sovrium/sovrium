/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { relayNamesRunId } from './automation-run-list-repository-live'
import type { SQL } from 'drizzle-orm'

/**
 * The filter behind a run's `childRunIds`: the runs whose relay names it. The
 * SQLite branch is run here against a real `bun:sqlite` table, since no E2E
 * spec runs on SQLite with a relayed run; the PostgreSQL branch is compiled
 * only. Both bind the run id, never inline it.
 */
/** The condition's text with its table qualifier dropped, and its parameters. */
const compile = (
  condition: SQL,
  dialect: PgDialect | SQLiteDialect
): { readonly sql: string; readonly params: unknown[] } => {
  const { sql, params } = dialect.sqlToQuery(condition)
  return { sql: sql.replaceAll(/"[a-z_.]+"\./g, ''), params }
}

describe('relayNamesRunId', () => {
  test('SQLite: matches exactly the runs whose relay names the run, with the id bound', () => {
    const hostile = "run-1' OR 1=1 --"
    const { sql, params } = compile(
      relayNamesRunId(dialectOf('sqlite'), 'run-1'),
      new SQLiteDialect()
    )
    expect(sql).not.toContain('run-1')
    expect(params).toEqual(['run-1'])

    const db = new Database(':memory:')
    db.run('CREATE TABLE runs (id TEXT PRIMARY KEY, relay TEXT)')
    const insert = db.prepare('INSERT INTO runs (id, relay) VALUES (?, ?)')
    insert.run('child-a', JSON.stringify({ run: 'run-1', through: 0 }))
    insert.run('child-b', JSON.stringify({ run: 'run-1', through: 2 }))
    insert.run('other', JSON.stringify({ run: 'run-2', through: 0 }))
    insert.run('outside', JSON.stringify({ outside: true }))
    insert.run('none', null)
    const ids = (runId: string): readonly string[] => {
      const compiled = compile(relayNamesRunId(dialectOf('sqlite'), runId), new SQLiteDialect())
      return db
        .query<{ id: string }, never[]>(`SELECT id FROM runs WHERE ${compiled.sql} ORDER BY id`)
        .all(...(compiled.params as never[]))
        .map((row) => row.id)
    }
    expect(ids('run-1')).toEqual(['child-a', 'child-b'])
    expect(ids('run-2')).toEqual(['other'])
    expect(ids(hostile)).toEqual([])
    db.close()
  })

  test('PostgreSQL: reads the relay run with ->> and binds the id', () => {
    const { sql, params } = compile(
      relayNamesRunId(dialectOf('postgres'), 'run-1'),
      new PgDialect()
    )
    expect(sql).toBe(`("relay"->>'run') = $1`)
    expect(params).toEqual(['run-1'])
  })
})
