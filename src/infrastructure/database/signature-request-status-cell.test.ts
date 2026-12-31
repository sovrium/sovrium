/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { dialectOf } from './drizzle/layer'
import { writeStatusCellOn } from './signature-request-queries'
import type { RawSqlRunner } from './sql/dialect-execute'

/**
 * The status cell a signature writes on its record is handed back as a
 * committed row change, the row as it stood and as written, so the caller
 * announces it once the signature's transaction committed.
 */

const dialect = dialectOf('sqlite')

const contracts = () => {
  const sqlite = new BunSqlite(':memory:')
  sqlite.run('CREATE TABLE contracts (id INTEGER PRIMARY KEY, title TEXT, status TEXT)')
  sqlite.run("INSERT INTO contracts VALUES (1, 'Lease', 'pending'), (2, 'Loan', 'pending')")
  return { sqlite, runner: drizzle({ client: sqlite }) as unknown as Readonly<RawSqlRunner> }
}

describe('writeStatusCellOn', () => {
  test('writes the cell and answers the row before and after', async () => {
    const { sqlite, runner } = contracts()
    const change = await writeStatusCellOn(runner, dialect, {
      ...{ tableName: 'contracts', recordId: '1' },
      ...{ field: 'status', value: 'signing' },
    })
    expect(change).toEqual({
      tableName: 'contracts',
      event: 'update',
      recordId: '1',
      previous: { id: 1, title: 'Lease', status: 'pending' },
      row: { id: 1, title: 'Lease', status: 'signing' },
    })
    expect(sqlite.query('SELECT id, status FROM contracts ORDER BY id').all()).toEqual([
      { id: 1, status: 'signing' },
      { id: 2, status: 'pending' },
    ])
  })

  test('answers nothing for a record that is gone', async () => {
    const { runner } = contracts()
    expect(
      await writeStatusCellOn(runner, dialect, {
        ...{ tableName: 'contracts', recordId: '9' },
        ...{ field: 'status', value: 'signing' },
      })
    ).toBeUndefined()
  })

  test('answers nothing for a table name that sanitises to nothing', async () => {
    const { runner } = contracts()
    expect(
      await writeStatusCellOn(runner, dialect, {
        ...{ tableName: '', recordId: '1' },
        ...{ field: 'status', value: 'signing' },
      })
    ).toBeUndefined()
  })
})
