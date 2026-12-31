/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { releaseTableNamesHeldByIndexes } from './derived-index-name-release'
import type { App } from '@/domain/models/app'

const indexNames = (db: Database) =>
  (db.query("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[])
    .map((row) => row.name)
    .toSorted()

const app = (...tables: readonly string[]) =>
  ({ name: 'desk', tables: tables.map((name, id) => ({ id, name, fields: [] })) }) as unknown as App

/** A database an earlier start left: `orders` with its derived and engine indexes. */
const earlierStart = () => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT, region TEXT, deleted_at TEXT)')
  db.exec('CREATE INDEX sovrium_orders_status ON orders (status)')
  db.exec('CREATE INDEX sovrium_orders_region ON orders (region)')
  db.exec('CREATE INDEX idx_orders_deleted_at ON orders (deleted_at)')
  return db
}

describe('releaseTableNamesHeldByIndexes', () => {
  test('drops the derived index a newly declared table takes the name of, and only it', async () => {
    const db = earlierStart()
    const released = await Effect.runPromise(
      releaseTableNamesHeldByIndexes(
        sqliteTransactionLike(db),
        app('orders', 'sovrium_orders_status')
      )
    )
    expect(released).toEqual(['sovrium_orders_status'])
    expect(indexNames(db)).toEqual(['idx_orders_deleted_at', 'sovrium_orders_region'])
    // The table can now be created under the name.
    db.exec('CREATE TABLE sovrium_orders_status (id INTEGER PRIMARY KEY)')
    db.close()
  })

  test('changes nothing when no table takes a derived index name', async () => {
    const db = earlierStart()
    const released = await Effect.runPromise(
      releaseTableNamesHeldByIndexes(sqliteTransactionLike(db), app('orders', 'customers'))
    )
    expect(released).toEqual([])
    expect(indexNames(db)).toEqual([
      'idx_orders_deleted_at',
      'sovrium_orders_region',
      'sovrium_orders_status',
    ])
    db.close()
  })
})
