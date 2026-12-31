/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { resetDbCache } from '../drizzle/db-bun'
import {
  getExistingColumnNames,
  listTableColumns,
  physicalRelationOn,
  resetTableColumnCache,
} from './dialect-introspection'
import type { RawSqlRunner } from './dialect-execute'

/**
 * A formula field is a GENERATED column. `pragma_table_info` omits those on
 * SQLite while `information_schema.columns` lists them on PostgreSQL, so a
 * catalog read that used it would project a formula column by name on one
 * dialect and silently drop it on the other.
 */

let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorDatabaseUrl
})

const dealsDb = () => {
  const sqlite = new Database(':memory:')
  sqlite.run(
    'CREATE TABLE deals (id INTEGER PRIMARY KEY, value REAL NOT NULL, value_with_tax REAL GENERATED ALWAYS AS (value * 1.2) VIRTUAL, stored_total REAL GENERATED ALWAYS AS (value * 2) STORED)'
  )
  return { sqlite, runner: drizzle({ client: sqlite }) }
}

describe('listTableColumns — SQLite', () => {
  beforeEach(resetTableColumnCache)

  test('lists generated (formula) columns beside the stored ones', async () => {
    const { sqlite, runner } = dealsDb()
    const names = (await listTableColumns('sqlite', runner, 'deals')).map((column) => column.name)
    expect(names.toSorted()).toEqual(['id', 'stored_total', 'value', 'value_with_tax'])
    sqlite.close()
  })

  test('keeps nullability and declared type', async () => {
    const { sqlite, runner } = dealsDb()
    const value = (await listTableColumns('sqlite', runner, 'deals')).find(
      (c) => c.name === 'value'
    )
    expect(value).toEqual({
      name: 'value',
      dataType: 'REAL',
      isNullable: false,
      columnDefault: null,
    })
    sqlite.close()
  })

  test('getExistingColumnNames resolves a formula column by name', async () => {
    const { sqlite, runner } = dealsDb()
    const existing = await getExistingColumnNames('sqlite', runner, 'deals', [
      'value_with_tax',
      'missing',
    ])
    expect([...existing]).toEqual(['value_with_tax'])
    sqlite.close()
  })
})

/**
 * A SQLite-shaped runner that counts its catalog lookups and answers with the
 * columns it currently holds (mutable, so a test can change the "schema").
 */
const countingRunner = (initial: readonly string[]) => {
  let columns = initial
  let calls = 0
  const runner: RawSqlRunner = {
    all: () => {
      calls += 1
      return columns.map((name) => ({ name, type: 'TEXT', notnull: 0, dflt_value: null }))
    },
  }
  return {
    runner,
    calls: () => calls,
    setColumns: (next: readonly string[]) => {
      columns = next
    },
  }
}

describe('listTableColumns — per-process column cache', () => {
  beforeEach(resetTableColumnCache)

  test('asks the catalog once per table, then answers from the cache', async () => {
    const { runner, calls } = countingRunner(['id', 'deleted_at'])
    await listTableColumns('sqlite', runner, 'orders')
    await listTableColumns('sqlite', runner, 'orders')
    await listTableColumns('sqlite', runner, 'invoices')
    expect(calls()).toBe(2)
  })

  test('concurrent first readers share one lookup', async () => {
    const { runner, calls } = countingRunner(['id'])
    await Promise.all([
      listTableColumns('sqlite', runner, 'orders'),
      listTableColumns('sqlite', runner, 'orders'),
    ])
    expect(calls()).toBe(1)
  })

  test('a reset (the schema initializer, the migrations) makes the next read ask again', async () => {
    const { runner, calls, setColumns } = countingRunner(['id', 'deleted_at'])
    expect((await listTableColumns('sqlite', runner, 'orders')).map((c) => c.name)).toEqual([
      'id',
      'deleted_at',
    ])
    setColumns(['id'])
    resetTableColumnCache()
    expect((await listTableColumns('sqlite', runner, 'orders')).map((c) => c.name)).toEqual(['id'])
    expect(calls()).toBe(2)
  })

  test('never keeps an empty answer, so a table created later is seen', async () => {
    const { runner, calls, setColumns } = countingRunner([])
    expect(await listTableColumns('sqlite', runner, 'late_table')).toEqual([])
    setColumns(['id'])
    expect((await listTableColumns('sqlite', runner, 'late_table')).map((c) => c.name)).toEqual([
      'id',
    ])
    expect(calls()).toBe(2)
  })

  test('evicts a rejected lookup', async () => {
    let fail = true
    const runner: RawSqlRunner = {
      all: () => {
        if (fail) throw new Error('catalog unavailable')
        return [{ name: 'id', type: 'TEXT', notnull: 0, dflt_value: null }]
      },
    }
    await expect(listTableColumns('sqlite', runner, 'orders')).rejects.toThrow(
      'catalog unavailable'
    )
    fail = false
    expect((await listTableColumns('sqlite', runner, 'orders')).map((c) => c.name)).toEqual(['id'])
  })

  test('is forgotten with the client, so the next database reads its own columns', async () => {
    const first = countingRunner(['id', 'deleted_at'])
    const second = countingRunner(['id'])
    expect((await listTableColumns('sqlite', first.runner, 'orders')).length).toBe(2)
    resetDbCache()
    expect((await listTableColumns('sqlite', second.runner, 'orders')).length).toBe(1)
  })
})

describe('physicalRelationOn — SQLite', () => {
  test('names the base table behind a view, and any other table as itself', async () => {
    const { sqlite, runner } = dealsDb()
    sqlite.run('CREATE TABLE quotes_base (id INTEGER PRIMARY KEY)')
    sqlite.run('CREATE VIEW quotes AS SELECT * FROM quotes_base')
    expect(await physicalRelationOn('sqlite', runner, 'quotes')).toBe('quotes_base')
    expect(await physicalRelationOn('sqlite', runner, 'deals')).toBe('deals')
    expect(await physicalRelationOn('sqlite', runner, 'quotes_base')).toBe('quotes_base')
    sqlite.close()
  })
})
