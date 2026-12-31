/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import { epochMsOf, snapshotsOf, tableNameHistoryOn } from './table-name-history-queries'
import type { RawSqlRunner } from './sql/dialect-execute'

/** A migrated in-memory SQLite holding `snapshots` as recorded migrations. */
const historyDatabase = (
  snapshots: readonly { readonly at: number | null; readonly schema: string }[]
) => {
  const client = new SqliteDatabase(':memory:')
  const orm = drizzle({ client })
  migrate(orm, { migrationsFolder: join(import.meta.dir, '../../../drizzle/sqlite') })
  snapshots.forEach((snapshot, index) =>
    client
      .query(
        'INSERT INTO system_migration_history (version, checksum, schema, applied_at) VALUES (?, ?, ?, ?)'
      )
      .run(index + 1, `c${index}`, snapshot.schema, snapshot.at)
  )
  return { client, runner: orm as unknown as RawSqlRunner }
}

describe('epochMsOf', () => {
  test('reads a Date, epoch milliseconds, numeric text and a date string', () => {
    expect(epochMsOf(new Date(1500))).toBe(1500)
    expect(epochMsOf(1500)).toBe(1500)
    expect(epochMsOf('1500.5')).toBe(1500.5)
    expect(epochMsOf('1970-01-01T00:00:01.500Z')).toBe(1500)
    expect(epochMsOf(null)).toBeUndefined()
    expect(epochMsOf('')).toBeUndefined()
  })
})

describe('snapshotsOf', () => {
  test('groups each version its tables, an id read as text and a missing one left out', () => {
    expect(
      snapshotsOf(
        [
          { version: 1, applied_ms: 100 },
          { version: 2, applied_ms: null },
        ],
        [
          { version: 1, table_id: 1, table_name: 'quotes' },
          { version: 2, table_id: null, table_name: 'estimates' },
        ]
      )
    ).toEqual([
      { appliedAtMs: 100, tables: [{ id: '1', name: 'quotes' }] },
      { appliedAtMs: undefined, tables: [{ name: 'estimates' }] },
    ])
  })
})

describe('tableNameHistoryOn (SQLite)', () => {
  test('a table replaced at the same place under an id given by position renames nothing', async () => {
    const { runner } = historyDatabase([
      {
        at: 100,
        schema: JSON.stringify({ tables: [{ id: 1, name: 'contracts' }], authoredTableIds: [] }),
      },
      {
        at: 200,
        schema: JSON.stringify({ tables: [{ id: 1, name: 'offers' }], authoredTableIds: [] }),
      },
    ])
    const history = await tableNameHistoryOn(runner, 'sqlite')
    expect(history.currentNameOf('contracts', 150)).toBeUndefined()
    expect(history.storedNamesOf('offers')).toEqual(['offers'])
  })

  test('reads a rename out of the recorded snapshots', async () => {
    const { runner } = historyDatabase([
      { at: 100, schema: JSON.stringify({ tables: [{ id: 1, name: 'contracts' }] }) },
      { at: 200, schema: JSON.stringify({ tables: [{ id: 1, name: 'agreements' }] }) },
    ])
    const history = await tableNameHistoryOn(runner, 'sqlite')
    expect(history.currentNameOf('contracts', 150)).toBe('agreements')
    expect(history.storedNamesOf('agreements')).toEqual(['agreements', 'contracts'])
  })

  test('keeps its reading until another migration is recorded', async () => {
    const { client, runner } = historyDatabase([
      { at: 100, schema: JSON.stringify({ tables: [{ id: 1, name: 'contracts' }] }) },
    ])
    const first = await tableNameHistoryOn(runner, 'sqlite')
    expect(await tableNameHistoryOn(runner, 'sqlite')).toBe(first)
    client
      .query(
        'INSERT INTO system_migration_history (version, checksum, schema, applied_at) VALUES (2, ?, ?, 200)'
      )
      .run('c2', JSON.stringify({ tables: [{ id: 1, name: 'agreements' }] }))
    const next = await tableNameHistoryOn(runner, 'sqlite')
    expect(next).not.toBe(first)
    expect(next.currentNameOf('contracts', 150)).toBe('agreements')
  })

  test('skips a snapshot that is not an object of tables', async () => {
    const { runner } = historyDatabase([
      { at: null, schema: JSON.stringify('not a snapshot') },
      { at: 100, schema: JSON.stringify({ tables: [{ id: 1, name: 'quotes' }] }) },
    ])
    const history = await tableNameHistoryOn(runner, 'sqlite')
    expect(history.currentNameOf('quotes', 150)).toBe('quotes')
  })
})
