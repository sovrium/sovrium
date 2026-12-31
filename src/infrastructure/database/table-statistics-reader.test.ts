/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  POSTGRES_READ_ONLY_STATEMENT,
  readPostgresStatistics,
  readSqliteStatistics,
} from './table-statistics-reader'

describe('readPostgresStatistics', () => {
  test('declares the transaction read-only before its first read and counts from reltuples', async () => {
    const statements: string[] = []
    const statistics = await readPostgresStatistics(
      async (statement) => {
        statements.push(statement)
        if (statement.includes('reltuples')) return [{ table_name: 'orders', estimate: 12_345.4 }]
        if (statement.includes('pg_index'))
          return [{ table_name: 'orders', index_name: 'orders_pkey', columns: 'id' }]
        return []
      },
      ['orders', 'missing']
    )
    expect(statements[0]).toBe(POSTGRES_READ_ONLY_STATEMENT)
    expect(statements.slice(1).every((statement) => /^\s*SELECT/.test(statement))).toBe(true)
    expect(statistics).toEqual([
      {
        table: 'orders',
        rows: 12_345,
        indexes: [{ name: 'orders_pkey', columns: ['id'], uniqueOrPartial: false }],
      },
    ])
  })
})

describe('readSqliteStatistics', () => {
  test('counts records and lists each index with its columns in order, and leaves no ANALYZE statistics', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'sovrium-advise-stats-'))
    const path = join(directory, 'app.db')
    try {
      const writer = new Database(path)
      writer.run('CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT, total REAL)')
      writer.run('CREATE INDEX idx_orders_total ON orders (total, status)')
      writer.run("INSERT INTO orders (status, total) VALUES ('open', 1), ('paid', 2)")
      writer.close()

      const statistics = readSqliteStatistics(path, ['orders', 'missing'])
      expect(statistics).toEqual([
        {
          table: 'orders',
          rows: 2,
          indexes: [
            { name: 'idx_orders_total', columns: ['total', 'status'], uniqueOrPartial: false },
          ],
        },
      ])

      const reader = new Database(path, { readonly: true })
      const stats = reader.query("SELECT name FROM sqlite_master WHERE name LIKE 'sqlite_stat%'")
      expect(stats.all()).toEqual([])
      reader.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('refuses a file that does not exist rather than creating it', () => {
    expect(() => readSqliteStatistics('/nonexistent-dir/advise.db', ['orders'])).toThrow()
  })
})
