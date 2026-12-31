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
import {
  reconcileTranslationMemory,
  translationMemoryRenames,
  undeclaredTranslationMemoryDelete,
} from './translation-memory-step'
import type { Table } from '@/domain/models/app/tables'

const products = (name: string, field: string): Table =>
  ({
    id: 1,
    name,
    fields: [
      { id: 1, name: field, type: 'single-line-text', translatable: true },
      { id: 2, name: 'sku', type: 'single-line-text' },
    ],
  }) as unknown as Table

const previous = { tables: [products('products', 'name')] }

const memoryDb = (): Database => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE system_record_translations (
    table_name TEXT, record_id TEXT, field_name TEXT, language TEXT,
    source_hash TEXT, settings_hash TEXT, value_hash TEXT,
    PRIMARY KEY (table_name, record_id, field_name, language))`)
  for (const row of [
    ['products', '1', 'name', 'fr'],
    ['products', '1', 'sku', 'fr'],
    ['dropped', '1', 'name', 'fr'],
  ]) {
    db.run(`INSERT INTO system_record_translations VALUES (?, ?, ?, ?, 's', 'p', 'v')`, row)
  }
  return db
}

const left = (db: Database): string[] =>
  db
    .query(
      'SELECT table_name, record_id, field_name FROM system_record_translations ORDER BY 1, 2, 3'
    )
    .all()
    .map((row) => Object.values(row as Record<string, string>).join('/'))

const reconcile = (db: Database, tables: readonly Table[], authored = new Set([1])) =>
  Effect.runPromise(
    reconcileTranslationMemory(sqliteTransactionLike(db), tables, {
      schema: previous,
      authoredIds: authored,
    })
  )

describe('the translation memory through a migration', () => {
  test('a table renamed under its written id takes its memory with it', async () => {
    const db = memoryDb()
    await reconcile(db, [products('catalogue', 'name')])
    expect(left(db)).toEqual(['catalogue/1/name'])
    db.close()
  })

  test('a field renamed in a renamed table takes its memory with it', async () => {
    expect(
      translationMemoryRenames([products('catalogue', 'title')], previous, new Set([1]))
    ).toEqual({
      tables: [['products', 'catalogue']],
      fields: [['catalogue', 'name', 'title']],
    })
    const db = memoryDb()
    await reconcile(db, [products('catalogue', 'title')])
    expect(left(db)).toEqual(['catalogue/1/title'])
    db.close()
  })

  test('the memory of an undeclared table or a field no longer translatable is deleted', async () => {
    const db = memoryDb()
    await reconcile(db, [products('products', 'name')])
    expect(left(db)).toEqual(['products/1/name'])
    await reconcile(db, [])
    expect(left(db)).toEqual([])
    db.close()
  })

  test('without a written id, a new name is no rename: the old memory is deleted', async () => {
    const db = memoryDb()
    await reconcile(db, [products('catalogue', 'name')], new Set())
    expect(left(db)).toEqual([])
    db.close()
  })

  test('binds every name, on PostgreSQL too', () => {
    const { sql, params } = undeclaredTranslationMemoryDelete('postgres', [
      products("it's", 'name'),
    ])
    expect(sql).toContain('system.record_translations')
    expect(sql).not.toContain("it's")
    expect(params).toEqual(["it's", 'name'])
  })
})
