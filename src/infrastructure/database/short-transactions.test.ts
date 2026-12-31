/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one turn of a long pass holds, by count: the items of a slice, and the
 * pages SQLite's log gathers before they are copied back. Never by a clock.
 */

import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { countingLogger } from '@/infrastructure/database/drizzle/counting-logger'
import { dialectOf, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeSerializedSqliteClient } from '@/infrastructure/database/drizzle/sqlite-serialized-client'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { applySqlitePragmas } from '@/infrastructure/database/sql/sqlite-pragmas'
import { inShortTransactions, newPace } from './short-transactions'
import type { SQL } from 'drizzle-orm'

const LARGEST_SLICE = 200
const ITEMS = Array.from({ length: 3000 }, (_, index) => index + 1)

/** A page of the database, and one of its log: the page behind a header of 24 bytes. */
const PAGE = 4096
const LOG_PAGE = PAGE + 24

describe('inShortTransactions on SQLite', () => {
  let folder = ''
  let raw: SqliteDatabase
  let database: DatabaseService
  const slices: number[] = []
  /** The pages the log holds as each slice starts, then at the end. */
  const logged: number[] = []

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'sovrium-short-transactions-'))
    const path = join(folder, 'app.db')
    raw = new SqliteDatabase(path, { create: true })
    raw.run(`PRAGMA page_size = ${String(PAGE)}`)
    applySqlitePragmas(raw)
    raw.run('CREATE TABLE item (id INTEGER PRIMARY KEY, times INTEGER NOT NULL, body TEXT)')
    // Each row fills more than half a page, so each item changes a page of its own.
    raw.run(
      `WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id + 1 FROM n WHERE id < ${String(ITEMS.length)})
       INSERT INTO item SELECT id, 0, printf('%.2500c', 'x') FROM n`
    )
    raw.run('PRAGMA wal_checkpoint(TRUNCATE)')
    const readLog = () => logged.push(Math.floor(statSync(`${path}-wal`).size / LOG_PAGE))
    database = {
      client: makeSerializedSqliteClient(
        raw,
        countingLogger
      ) as unknown as DatabaseService['client'],
      dialect: dialectOf('sqlite'),
    }
    await inShortTransactions(database, ITEMS, async ({ tx, dialect }, slice) => {
      readLog()
      slices.push(slice.length)
      await executeRawOn(
        dialect.kind,
        tx,
        sql`UPDATE item SET times = times + 1 WHERE id BETWEEN ${slice[0]} AND ${slice.at(-1)}`
      )
    })
    readLog()
  })

  afterAll(() => {
    raw.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('goes over every item once, at most two hundred in one transaction', () => {
    expect(raw.query('SELECT DISTINCT times FROM item').all()).toEqual([{ times: 1 }])
    expect(slices.reduce((total, count) => total + count, 0)).toBe(ITEMS.length)
    expect(Math.max(...slices)).toBeLessThanOrEqual(LARGEST_SLICE)
  })

  test('never gathers more pages in the log than one slice changed', () => {
    expect(Math.max(...logged)).toBeGreaterThan(0)
    expect(Math.max(...logged)).toBeLessThanOrEqual(Math.max(...slices))
  })
})

describe('newPace', () => {
  test('sizes the next slice to its target, at most twice the last one', () => {
    const pace = newPace({ first: 5, targetMs: 15 })
    expect(pace.size()).toBe(5)
    pace.took(5, 50)
    expect(pace.size()).toBe(1)
    pace.took(1, 0.1)
    expect(pace.size()).toBe(2)
    pace.took(2, 100)
    expect(pace.size()).toBe(1)
  })

  test('starts at twenty-five items for forty milliseconds when nothing is said', () => {
    const pace = newPace()
    expect(pace.size()).toBe(25)
    pace.took(25, 25)
    expect(pace.size()).toBe(40)
  })
})

/** A PostgreSQL handle that keeps the text of each statement in `into`. */
const recording = (into: string[]) => ({
  execute: async (query: SQL) => {
    into.push(new PgDialect().sqlToQuery(query).sql)
    return []
  },
})

describe('inShortTransactions on PostgreSQL', () => {
  test('runs the transactions and nothing beside them', async () => {
    const beside: string[] = []
    const within: string[] = []
    const client = {
      ...recording(beside),
      transaction: (body: (tx: unknown) => Promise<unknown>) => body(recording(within)),
    }
    await inShortTransactions(
      {
        client: client as unknown as DatabaseService['client'],
        dialect: dialectOf('postgres'),
      },
      [1],
      async () => undefined
    )
    expect(within).toEqual(['SET TRANSACTION READ WRITE'])
    expect(beside).toEqual([])
  })
})
