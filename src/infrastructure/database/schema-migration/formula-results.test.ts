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
import { readFormulaResults } from './formula-results'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

const CLIENT = { id: 1, name: 'client', type: 'single-line-text' }
const DAYS = { id: 2, name: 'days', type: 'integer' }
const LABEL = { id: 3, name: 'label', type: 'single-line-text' }
/** A formula a trigger keeps up, since it reads the day. */
const WORKED = {
  ...{ id: 3, name: 'label', type: 'formula', resultType: 'string' },
  formula: "CASE WHEN CURRENT_DATE > '2020-01-01' THEN client ELSE '' END",
}

const invoices = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'invoices', fields, ...extra }) as unknown as Table

/** What the edit from `before` to `after` finds, and every statement it ran. */
const readIn = async (tx: TransactionLike, before: Table, after: Table) => {
  const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'invoices'))
  const run: string[] = []
  const watched = {
    dialect: tx.dialect,
    unsafe: (sql: string, params?: readonly unknown[]) => {
      run.push(sql)
      return tx.unsafe(sql, params as unknown[])
    },
  } as unknown as TransactionLike
  const { workedOut, notices } = await Effect.runPromise(
    readFormulaResults({
      ...{ tx: watched, table: after, source: 'invoices', existingColumns },
      previousSchema: { tables: [before] },
    })
  )
  return { workedOut: [...workedOut], notices, run }
}

/** The edit over a SQLite table filled by `rows`: client, days, label, deleted_at. */
const read = (
  rows: readonly (readonly [string | null, number | null, unknown, string | null])[],
  {
    before = WORKED,
    after = LABEL,
    extra = {},
    column = 'TEXT',
    then = [],
  }: {
    before?: object
    after?: object
    extra?: object
    column?: string
    then?: readonly string[]
  } = {}
) => {
  const db = new Database(':memory:')
  db.exec(
    `CREATE TABLE invoices (id INTEGER PRIMARY KEY, client TEXT, days INTEGER, label ${column}, deleted_at TEXT)`
  )
  rows.forEach((row) =>
    db
      .query('INSERT INTO invoices (client, days, label, deleted_at) VALUES (?, ?, ?, ?)')
      .run(...(row as never))
  )
  then.forEach((sql) => db.exec(sql))
  return readIn(
    sqliteTransactionLike(db),
    invoices([CLIENT, DAYS, before]),
    invoices([CLIENT, DAYS, after], extra)
  )
}

const ANA = ['Ana', 2, 'Ana', null] as const

describe('readFormulaResults', () => {
  test('a column holding what its formula works out, in the trash and from empty inputs too', async () => {
    const { workedOut, notices } = await read([
      ANA,
      ['Bob', 3, 'Bob', '2026-01-02'],
      [null, null, null, null],
    ])
    expect(workedOut).toEqual(['label'])
    expect(notices).toEqual([
      "Table 'invoices': `label` is no longer worked out, so it starts empty. To keep the results, leave the formula and give the new field another name and another id.",
    ])
  })

  test('the new field under another name', async () => {
    const { workedOut, notices } = await read([ANA], { after: { ...LABEL, name: 'title' } })
    expect(workedOut).toEqual(['label'])
    expect(notices).toEqual([
      "Table 'invoices': `title` takes the place of `label`, which was worked out, and starts empty. To keep the results, leave the formula and give the new field another name and another id.",
    ])
  })

  test('nothing is said of a field that finds a column of its name with values in it', async () => {
    const after = { ...LABEL, name: 'title' }
    const column = 'ALTER TABLE invoices ADD COLUMN title TEXT'
    const filled = await read([ANA], {
      after,
      then: [column, `UPDATE invoices SET title = 'First stay'`],
    })
    expect([filled.workedOut, filled.notices]).toEqual([['label'], []])
    const empty = await read([ANA], { after, then: [column] })
    expect(empty.notices).toHaveLength(1)
  })

  test('one value the formula does not work out is enough to ask', async () => {
    const others = [
      ['Bob', 3, 'by hand', null],
      ['Bob', 3, 'by hand', '2026-01-02'],
      ['Bob', 3, 'bob', null],
      ['Bob', 3, 'Bob ', null],
      ['Bob', 3, '', null],
      [null, 3, 'by hand', null],
    ] as const
    const found = await Promise.all(others.map((other) => read([ANA, other])))
    expect(found.map(({ workedOut }) => workedOut)).toEqual(others.map(() => []))
  })

  test('a text is compared as a text, never as the number it spells', async () => {
    const before = {
      ...WORKED,
      formula: "CASE WHEN CURRENT_DATE > '2020-01-01' THEN days ELSE 0 END",
    }
    expect((await read([['Ana', 7, '7', null]], { before })).workedOut).toEqual(['label'])
    expect((await read([['Ana', 7, '007', null]], { before })).workedOut).toEqual([])
    const plain = { ...WORKED, formula: 'days' }
    expect((await read([['Ana', 7, '7.0', null]], { before: plain })).workedOut).toEqual([])
  })

  test('a column of another type takes no value for another', async () => {
    const asked = ['INTEGER', 'NUMERIC'].map((column) => read([['007', 7, 7, null]], { column }))
    expect((await Promise.all(asked)).map(({ workedOut }) => workedOut)).toEqual([[], []])
    const blob = read([['007', 7, new TextEncoder().encode('007'), null]], { column: 'BLOB' })
    expect((await blob).workedOut).toEqual([])
    const kept = ['INTEGER', 'NUMERIC'].map((column) => read([['7', 7, 7, null]], { column }))
    expect((await Promise.all(kept)).map(({ workedOut }) => workedOut)).toEqual([
      ['label'],
      ['label'],
    ])
  })

  test('a collation of the column takes no text for another', async () => {
    const shouted = ['Ana', 2, 'ANA', null] as const
    const ignoringCase = 'TEXT COLLATE NOCASE'
    expect((await read([shouted], { column: ignoringCase })).workedOut).toEqual([])
    expect((await read([ANA], { column: ignoringCase })).workedOut).toEqual(['label'])
  })

  test('a new field its own definition fills is not said to start empty', async () => {
    const { notices } = await read([ANA], { after: { ...LABEL, default: 'to fill in' } })
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('so it starts with the values its own definition gives')
  })

  test('a formula that cannot be worked out is asked about', async () => {
    const before = {
      ...WORKED,
      formula: "CASE WHEN CURRENT_DATE > '2020-01-01' THEN gone ELSE '' END",
    }
    expect((await read([ANA], { before })).workedOut).toEqual([])
  })

  test('a column under a field worked out by the view is never taken for its results', async () => {
    const before = {
      ...{ id: 3, name: 'label', type: 'lookup' },
      ...{ relationshipField: 'days', relatedField: 'rate' },
    }
    const after = { ...LABEL, name: 'title' }
    const found = await read([ANA], { before, after })
    expect([found.workedOut, found.notices]).toEqual([[], []])
  })

  test('a table that allows it is told, and nothing is compared', async () => {
    const found = await read([ANA], { extra: { allowDestructive: true } })
    expect(found.notices).toHaveLength(1)
    expect(found.run).toHaveLength(1)
  })

  test('nothing is said of a column no record fills', async () => {
    expect((await read([])).notices).toEqual([])
    expect((await read([['Ana', 2, null, null]])).notices).toEqual([])
  })

  test('any other edit reads nothing', async () => {
    const edits = [
      { before: LABEL, after: LABEL },
      { before: WORKED, after: WORKED },
      { before: LABEL, after: WORKED },
      { before: LABEL, after: { ...LABEL, name: 'title' } },
      { before: WORKED, after: { ...WORKED, formula: 'client' } },
    ]
    const found = await Promise.all(edits.map((edit) => read([ANA], edit)))
    expect(found.map(({ run }) => run)).toEqual(edits.map(() => []))
  })

  test('a column the database generates needs no comparison', async () => {
    const db = new Database(':memory:')
    db.exec(`CREATE TABLE invoices (id INTEGER PRIMARY KEY, client TEXT, days INTEGER,
      label TEXT GENERATED ALWAYS AS (UPPER(client)) STORED)`)
    db.exec(`INSERT INTO invoices (client) VALUES ('Ana')`)
    const { workedOut, run } = await readIn(
      sqliteTransactionLike(db),
      invoices([CLIENT, DAYS, { ...WORKED, formula: 'UPPER(client)' }]),
      invoices([CLIENT, DAYS, LABEL])
    )
    expect(workedOut).toEqual(['label'])
    expect(run.some((sql) => sql.startsWith('SELECT 1 AS other'))).toBe(false)
  })
})

/** A PostgreSQL inside a transaction or not, whose comparison answers `compared`. */
const postgres = (
  inTransaction: boolean,
  compared: () => readonly unknown[],
  column: readonly unknown[] = [{ type: 'text', collated: true }]
) => {
  const run: string[] = []
  const answer = (sql: string): readonly unknown[] => {
    if (sql.startsWith('SAVEPOINT') && !inTransaction)
      throw new Error('SAVEPOINT can only be used in transaction blocks')
    if (sql.startsWith('SELECT 1 AS held')) return [{ held: 1 }]
    if (sql.startsWith('SELECT format_type')) return column
    return sql.startsWith('SELECT 1 AS other') ? compared() : []
  }
  const tx = {
    dialect: 'postgres',
    unsafe: async (sql: string) => {
      run.push(sql)
      return answer(sql)
    },
  } as unknown as TransactionLike
  return { tx, run }
}

/** What a formula replaced on that PostgreSQL is found to be, and every statement it ran. */
const findOnPostgres = async (
  inTransaction: boolean,
  compared: () => readonly unknown[],
  column?: readonly unknown[]
) => {
  const { tx, run } = postgres(inTransaction, compared, column)
  const { workedOut } = await Effect.runPromise(
    readFormulaResults({
      ...{ tx, table: invoices([CLIENT, DAYS, LABEL]), source: 'invoices' },
      existingColumns: new Map(
        ['client', 'days', 'label'].map((name) => [
          name,
          { dataType: 'text', isNullable: 'YES', columnDefault: null },
        ])
      ),
      previousSchema: { tables: [invoices([CLIENT, DAYS, WORKED])] },
    })
  )
  return { workedOut: [...workedOut], run }
}

describe('readFormulaResults on PostgreSQL', () => {
  test('compares in the settings of the triggers, and leaves neither them nor a failure behind', async () => {
    const same = await findOnPostgres(true, () => [])
    expect(same.workedOut).toEqual(['label'])
    expect(same.run).toContain("SET LOCAL TimeZone TO 'UTC'")
    expect(same.run.at(-2)).toBe('ROLLBACK TO SAVEPOINT formula_results')

    const failed = await findOnPostgres(true, () => {
      throw new Error('invalid input syntax')
    })
    expect(failed.workedOut).toEqual([])
    expect(failed.run.slice(-2)).toEqual([
      'ROLLBACK TO SAVEPOINT formula_results',
      'RELEASE SAVEPOINT formula_results',
    ])
    expect((await findOnPostgres(true, () => [{ other: 1 }])).workedOut).toEqual([])
  })

  test('compares texts byte for byte, and no column but the one the engine makes', async () => {
    const same = await findOnPostgres(true, () => [])
    const comparison = same.run.find((sql) => sql.startsWith('SELECT 1 AS other'))
    expect(comparison).toContain('t.label COLLATE "C" IS DISTINCT FROM')
    const byHand = await findOnPostgres(true, () => [], [])
    expect(byHand.workedOut).toEqual([])
    expect(byHand.run.some((sql) => sql.startsWith('SELECT 1 AS other'))).toBe(false)
  })

  test('opens a transaction of its own where there is none', async () => {
    const { workedOut, run } = await findOnPostgres(false, () => [])
    expect(workedOut).toEqual(['label'])
    expect(run).toContain('BEGIN')
    expect(run.at(-1)).toBe('ROLLBACK')
  })
})
