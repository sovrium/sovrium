/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { getExistingColumns, type TransactionLike } from './sql-execution'

/**
 * `getExistingColumns` is what the table-migration diff compares a config
 * against. A column missing from it is re-added on the next migration, so a
 * GENERATED (formula) column must be listed on both dialects.
 */

let priorDatabaseUrl: string | undefined

const withDatabaseUrl = (value: string | undefined): void => {
  if (value === undefined) {
    delete process.env.DATABASE_URL
  } else {
    process.env.DATABASE_URL = value
  }
}

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
})

afterAll(() => {
  withDatabaseUrl(priorDatabaseUrl)
})

describe('getExistingColumns — SQLite', () => {
  test('lists a generated (formula) column beside the stored ones', async () => {
    withDatabaseUrl(undefined)
    const db = new Database(':memory:')
    db.run(
      'CREATE TABLE deals (id INTEGER PRIMARY KEY, value REAL, value_with_tax REAL GENERATED ALWAYS AS (value * 1.2) VIRTUAL, stored_total REAL GENERATED ALWAYS AS (value * 2) STORED)'
    )
    const tx: TransactionLike = {
      dialect: 'sqlite',
      unsafe: async (statement) => db.query(statement).all() as readonly unknown[],
    }
    const columns = await Effect.runPromise(getExistingColumns(tx, 'deals'))
    expect([...columns.keys()].toSorted()).toEqual([
      'id',
      'stored_total',
      'value',
      'value_with_tax',
    ])
    db.close()
  })
})

describe('getExistingColumns — PostgreSQL', () => {
  test('keeps every row information_schema returns, generated columns included', async () => {
    withDatabaseUrl('postgres://user:pass@localhost:5432/db')
    const statements: string[] = []
    const tx: TransactionLike = {
      dialect: 'postgres',
      unsafe: async (statement) => {
        statements.push(statement)
        return [
          { column_name: 'id', data_type: 'integer', is_nullable: 'NO', column_default: null },
          {
            column_name: 'value_with_tax',
            data_type: 'numeric',
            is_nullable: 'YES',
            column_default: null,
          },
        ]
      },
    }
    const columns = await Effect.runPromise(getExistingColumns(tx, 'deals'))
    expect([...columns.keys()]).toEqual(['id', 'value_with_tax'])
    expect(statements[0]).toContain('information_schema.columns')
    expect(statements[0]).not.toContain('is_generated')
  })
})
