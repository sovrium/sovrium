/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { stampRecordLanguages } from '../sql/sql-translatable-columns'
import { languageUniqueRefusals, liveMapColumns } from './language-unique-preflight'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalDatabaseUrl
})

/** An in-memory SQLite database as the migration reads it. */
const sqliteTx = (statements: readonly string[]): TransactionLike => {
  const db = new Database(':memory:')
  statements.forEach((statement) => db.run(statement))
  return {
    dialect: 'sqlite',
    unsafe: async (sql, params) =>
      db.query(sql.replace(/\$\d+/g, '?')).all(...((params ?? []) as never[])) as unknown[],
  }
}

const products = (slug: object): Table =>
  stampRecordLanguages(
    [
      {
        id: 1,
        name: 'products',
        fields: [{ id: 3, name: 'slug', type: 'single-line-text', unique: true, ...slug }],
      } as unknown as Table,
    ],
    ['en', 'fr']
  )[0]!

const SHOP = [
  `CREATE TABLE products (id INTEGER PRIMARY KEY, slug TEXT, deleted_at TEXT, CONSTRAINT check_slug_languages CHECK (json_valid(slug)))`,
  `INSERT INTO products (id, slug) VALUES (11, '{"en":"linen-shirt","fr":"chemise"}'), (12, '{"en":"washed-shirt","fr":"chemise"}'), (13, '{"en":"trousers","fr":"pantalon"}'), (14, '{"fr":"linen-shirt"}')`,
]

describe('liveMapColumns', () => {
  test('reads the columns a json_valid CHECK holds, on SQLite', async () => {
    const columns = await Effect.runPromise(liveMapColumns(sqliteTx(SHOP), 'products', new Map()))
    expect([...columns]).toEqual(['slug'])
  })
})

describe('languageUniqueRefusals', () => {
  test('refuses a language two live records share a value in, naming the value and the ids', async () => {
    const refusals = await Effect.runPromise(
      languageUniqueRefusals({
        tx: sqliteTx(SHOP),
        table: products({ translatable: true }),
        relation: 'products',
        mapColumns: new Set(['slug']),
        missing: [
          { name: 'products_slug_en_key', field: 'slug', code: 'en' },
          { name: 'products_slug_fr_key', field: 'slug', code: 'fr' },
        ],
        collapsing: [],
      })
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('"chemise" (fr): records 11, 12')
    expect(refusals[0]).not.toContain('pantalon')
  })

  test('refuses a collapse whose values two live records would share', async () => {
    const refusals = await Effect.runPromise(
      languageUniqueRefusals({
        tx: sqliteTx(SHOP),
        table: products({}),
        relation: 'products',
        mapColumns: new Set(['slug']),
        missing: [],
        collapsing: ['slug'],
      })
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('"linen-shirt": records 11, 14')
  })

  test('probes nothing on a column that holds no maps yet', async () => {
    const refusals = await Effect.runPromise(
      languageUniqueRefusals({
        tx: sqliteTx(SHOP),
        table: products({ translatable: true }),
        relation: 'products',
        mapColumns: new Set(),
        missing: [{ name: 'products_slug_fr_key', field: 'slug', code: 'fr' }],
        collapsing: ['slug'],
      })
    )
    expect(refusals).toEqual([])
  })
})
