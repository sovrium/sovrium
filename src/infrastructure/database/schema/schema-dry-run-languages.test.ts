/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { planLanguageWarnings } from './schema-dry-run-languages'
import type { TransactionLike } from '../sql/sql-execution'
import type { App } from '@/domain/models/app'

/** The warnings for one row of `table` holding `{ en, de }` in `field`, with `de` no longer declared. */
const warningsFor = async (table: string, field: string) => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, "${field}" TEXT)`)
  db.run(`INSERT INTO "${table}" ("${field}") VALUES (?)`, ['{"en":"Hello","de":"Hallo"}'])
  const tx: TransactionLike = { dialect: 'sqlite', unsafe: async (text) => db.query(text).all() }
  const tables = [
    { id: 1, name: table, fields: [{ id: 1, name: field, type: 'long-text', translatable: true }] },
  ] as unknown as NonNullable<App['tables']>
  const app = {
    name: 'phrasebook',
    languages: { default: 'en', supported: [{ code: 'en' }] },
    tables,
  } as unknown as App
  const changes = await Effect.runPromise(planLanguageWarnings(tx, tables, app, 'sqlite'))
  return changes.flatMap((change) => change.warnings ?? [])
}

describe('planLanguageWarnings on SQLite', () => {
  test.each([
    ['phrases', 'text'],
    ['phrases', 'key'],
    ['phrases', 'value'],
    ['languages', 'key'],
    ['e', 'held'],
    ['l', 'type'],
  ])('names the language left behind in %s.%s', async (table, field) => {
    const warnings = await warningsFor(table, field)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain(`${table}.${field} holds values in "de"`)
  })
})
