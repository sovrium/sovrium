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
import { getExistingColumns } from '../sql/sql-execution'
import { viewFieldReplacementNotices } from './view-field-replacements'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

const CLIENT = { id: 1, name: 'client', type: 'single-line-text' }
const CUSTOMER = {
  ...{ id: 2, name: 'customer', type: 'relationship' },
  ...{ relatedTable: 'customers', relationType: 'many-to-one' },
}
const TERMS = {
  ...{ id: 3, name: 'terms', type: 'lookup' },
  ...{ relationshipField: 'customer', relatedField: 'terms' },
}
const SUMMARY = {
  ...{ id: 4, name: 'summary', type: 'formula', resultType: 'string' },
  formula: "CONCAT(client, ', ', terms)",
}
const text = (id: number, name: string, extra: object = {}): object => ({
  ...{ id, name, type: 'single-line-text' },
  ...extra,
})

const invoices = (fields: readonly object[]): Table =>
  ({ id: 1, name: 'invoices', fields: [CLIENT, CUSTOMER, ...fields] }) as unknown as Table

/** What the edit is said to do, and what it read, on a table holding `rows` and a column more. */
const said = async (
  before: readonly object[],
  after: readonly object[],
  { rows = 1, column = '' }: { rows?: number; column?: string } = {}
) => {
  const db = new Database(':memory:')
  db.exec(
    `CREATE TABLE invoices_base (id INTEGER PRIMARY KEY, client TEXT, customer INTEGER${column})`
  )
  Array.from({ length: rows }, () => db.exec(`INSERT INTO invoices_base (client) VALUES ('Ana')`))
  if (column.includes('kept')) db.exec(`UPDATE invoices_base SET terms = 'typed'`)
  const tx = sqliteTransactionLike(db)
  const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'invoices_base'))
  const run: string[] = []
  const watched = {
    dialect: 'sqlite',
    unsafe: (sql: string, params?: readonly unknown[]) => {
      run.push(sql)
      return tx.unsafe(sql, params as unknown[])
    },
  } as unknown as TransactionLike
  const notices = await Effect.runPromise(
    viewFieldReplacementNotices({
      ...{ tx: watched, table: invoices(after), source: 'invoices_base', existingColumns },
      previousSchema: { tables: [invoices(before)] },
    })
  )
  return { notices, run }
}

describe('viewFieldReplacementNotices', () => {
  test('names each stored field in the place of a lookup or of a formula that reads one', async () => {
    const { notices } = await said([TERMS, SUMMARY], [text(3, 'terms'), text(4, 'reminder')])
    expect(notices).toEqual([
      "Table 'invoices': `terms` is no longer worked out, so it starts empty. To keep what was shown, leave the lookup and give the new field another name and another id.",
      "Table 'invoices': `reminder` takes the place of `summary`, which was worked out, and starts empty. To keep the results, leave the formula and give the new field another name and another id.",
    ])
  })

  test('names one in the place of a rollup or a count', async () => {
    const kinds = ['rollup', 'count'] as const
    const found = await Promise.all(
      kinds.map((type) => said([{ ...TERMS, type }], [text(9, 'terms')]))
    )
    found.forEach(({ notices }, at) => {
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain(`leave the ${kinds[at]} and`)
    })
  })

  test('names a set of links in the place of a lookup, which has no column either', async () => {
    const links = { type: 'relationship', relatedTable: 'customers', relationType: 'many-to-many' }
    expect((await said([TERMS], [text(3, 'terms', links)])).notices).toHaveLength(1)
  })

  test('a table that holds no record is told nothing', async () => {
    expect((await said([TERMS], [text(3, 'terms')], { rows: 0 })).notices).toEqual([])
  })

  test('a field that takes the values a column of its name holds does not start empty', async () => {
    const kept = ', terms TEXT /* kept */'
    expect((await said([TERMS], [text(3, 'terms')], { column: kept })).notices).toEqual([])
    const empty = await said([TERMS], [text(3, 'terms')], { column: ', terms TEXT' })
    expect(empty.notices).toHaveLength(1)
  })

  test('a field its own definition fills does not start empty', async () => {
    const { notices } = await said([TERMS], [text(3, 'terms', { default: '30 days' })])
    expect(notices).toEqual([])
    // SQLite numbers the records to come, not those already there.
    expect((await said([TERMS], [text(3, 'terms', { type: 'autonumber' })])).notices).toHaveLength(
      1
    )
  })

  test('any other edit is told nothing, and reads nothing', async () => {
    const edits = [
      [[TERMS], [TERMS]],
      [[TERMS], []],
      [[TERMS], [TERMS, text(9, 'reminder')]],
      [[TERMS], [{ ...TERMS, id: 9 }, text(3, 'reminder')]],
      [[TERMS], [{ ...TERMS, name: 'conditions' }]],
      [[TERMS], [{ ...SUMMARY, id: 3, name: 'terms', formula: 'UPPER(client)' }]],
      [[text(3, 'terms')], [text(3, 'conditions')]],
      [[{ ...SUMMARY, formula: 'UPPER(client)' }], [text(4, 'summary')]],
    ] as const
    const found = await Promise.all(edits.map(([before, after]) => said(before, after)))
    expect(found).toEqual(edits.map(() => ({ notices: [], run: [] })))
  })
})
