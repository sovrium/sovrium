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
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import { ddlAfterRenames } from './sqlite-check-drift'
import { planStructure } from './structure-plan'
import { migrateExistingTableEffect } from './table-migrate-effects'
import type { Table } from '@/domain/models/app/tables'

const table = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'invoices', fields, ...extra }) as unknown as Table

const HOURS = { id: 1, name: 'hours', type: 'integer' }
const NOTE = { id: 2, name: 'note', type: 'single-line-text' }
const before = table([HOURS, NOTE])

const seeded = (note: string | null = 'kept', definition: Table = before) => {
  const db = new Database(':memory:')
  db.run(
    generateCreateTableSQL(definition, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([definition]),
    })
  )
  db.query('INSERT INTO invoices (hours, note) VALUES (3, ?)').run(note)
  return db
}

const paramsOf = async (db: Database, edited: Table, previous: Table) => {
  const tx = sqliteTransactionLike(db)
  return {
    ...{ tx, table: edited, source: 'invoices', physicalTableName: 'invoices' },
    existingColumns: await Effect.runPromise(getExistingColumns(tx, 'invoices')),
    previousSchema: { tables: [previous] },
    tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([edited]),
  }
}

const planOf = async (db: Database, edited: Table, previous: Table = before) =>
  Effect.runPromise(planStructure(await paramsOf(db, edited, previous)))

const start = async (db: Database, edited: Table, previous: Table = before) =>
  Effect.runPromise(migrateExistingTableEffect(await paramsOf(db, edited, previous)))

const row = (db: Database) => db.query('SELECT * FROM invoices').get() as Record<string, unknown>

/** The note renamed, its type given, beside a ceiling on the hours. */
const edited = (type: string) =>
  table([
    { ...HOURS, max: 10 },
    { ...NOTE, name: 'remark', type },
  ])

describe('planStructure', () => {
  test('nothing edited is nothing to do', async () => {
    expect(await planOf(seeded(), before)).toMatchObject({ road: 'none', warnings: [] })
  })

  test('a plain rename is one ALTER, with no rebuild after it', async () => {
    const plan = await planOf(seeded(), table([HOURS, { ...NOTE, name: 'remark' }]))
    expect(plan).toMatchObject({ road: 'alter', rebuildsAfter: false })
    expect(plan.statements).toHaveLength(1)
  })

  test('a stored field that becomes a formula rebuilds the table', async () => {
    const total = {
      id: 3,
      name: 'total',
      type: 'formula',
      formula: 'hours * 2',
      resultType: 'number',
    }
    const worked = { ...total, id: 2, name: 'note' }
    const allowed = table([HOURS, worked], { allowDestructive: true })
    expect((await planOf(seeded(), allowed)).road).toBe('rebuild')
  })

  test('a stored field in the place of a rollup is said to start empty, without asking', async () => {
    const spent = { ...{ id: 3, name: 'spent', type: 'rollup' }, relationshipField: 'expenses' }
    const typed = table([HOURS, NOTE, { id: 3, name: 'spent', type: 'integer' }])
    const plan = await planOf(seeded(), typed, table([HOURS, NOTE, spent]))
    expect(plan.refusals).toEqual([])
    expect(plan.warnings).toEqual([expect.stringContaining('leave the rollup and give')])
  })

  describe('a stored field in the place of a formula that reads the day', () => {
    const worked = table([
      HOURS,
      {
        ...{ ...NOTE, type: 'formula', resultType: 'string' },
        formula: "CASE WHEN CURRENT_DATE > '2020-01-01' THEN hours ELSE 0 END",
      },
    ])
    /** The hours get another name and a ceiling in the same edit, which rebuilds the table. */
    const typed = table([{ ...HOURS, name: 'worked_hours', max: 10 }, NOTE])

    test('starts empty and says so once, without asking, when the column holds its results', async () => {
      const db = seeded('3', worked)
      const plan = await planOf(db, typed, worked)
      expect(plan.refusals).toEqual([])
      expect(plan.warnings).toHaveLength(1)
      expect(plan.warnings[0]).toContain('`note` is no longer worked out, so it starts empty')
      await start(db, typed, worked)
      expect(row(db)).toMatchObject({ worked_hours: 3, note: null })
    })

    test('gives way under another name when the field its formula reads is renamed too', async () => {
      const db = seeded('3', worked)
      // SQLite refuses to drop an indexed column: its drop waits for the rebuild.
      db.run('CREATE INDEX invoices_by_note ON invoices (note)')
      const agreed = table([
        { ...HOURS, name: 'worked_hours' },
        { ...NOTE, name: 'agreed' },
      ])
      expect(await planOf(db, agreed, worked)).toMatchObject({ road: 'alter', rebuildsAfter: true })
      await start(db, agreed, worked)
      expect(row(db)).toMatchObject({ worked_hours: 3, agreed: null })
      expect(Object.keys(row(db))).not.toContain('note')
    })

    test('is refused by the plan and by the start when the column holds anything else', async () => {
      const db = seeded('by hand', worked)
      const refusal = /`note`.*its column holds values the field does not work out/
      await expect(planOf(db, typed, worked)).rejects.toThrow(refusal)
      await expect(start(db, typed, worked)).rejects.toThrow(refusal)
      expect(row(db)).toMatchObject({ hours: 3, note: 'by hand' })
    })
  })

  describe('a rename beside a constraint SQLite takes only by a rebuild', () => {
    test('is announced, and the value follows', async () => {
      const db = seeded()
      const plan = await planOf(db, edited('single-line-text'))
      expect(plan).toMatchObject({ road: 'alter', rebuildsAfter: true, refusals: [] })
      expect([...plan.fieldRenames]).toEqual([['note', 'remark']])
      await start(db, edited('single-line-text'))
      expect(row(db)).toMatchObject({ hours: 3, remark: 'kept' })
      expect(() => db.run('UPDATE invoices SET hours = 11')).toThrow()
    })

    test('is refused by the plan as by the start when the new type cannot hold a value', async () => {
      const db = seeded()
      const { refusals } = await planOf(db, edited('integer'))
      expect(refusals.join()).toMatch(/note|remark/)
      await expect(start(db, edited('integer'))).rejects.toThrow(refusals[0] as string)
      expect(row(db)).toMatchObject({ hours: 3, note: 'kept' })
    })
  })

  test('a table that loses its last computed field is not copied again: its rows have moved', async () => {
    const computed = { id: 3, name: 'lines', type: 'count', relationshipField: 'hours' }
    const viewBacked = table([HOURS, NOTE, computed])
    expect(await planOf(seeded(), before, viewBacked)).toMatchObject({ road: 'none' })
  })

  test('a removal withheld from SQLite, and refused, is thrown', async () => {
    await expect(planOf(seeded(), table([HOURS]))).rejects.toThrow('Dropping column(s) [note]')
    expect(await planOf(seeded(null), table([HOURS]))).toMatchObject({ columnsToDrop: ['note'] })
  })
})

test('a key on a relation still to be renamed is one the start will rebuild', async () => {
  const invoices = table([{ id: 1, name: 'client', type: 'relationship', relatedTable: 'clients' }])
  const db = new Database(':memory:')
  db.run('CREATE TABLE clients (id INTEGER PRIMARY KEY)')
  db.run(
    generateCreateTableSQL(invoices, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([invoices]),
    })
  )
  const params = await paramsOf(db, invoices, invoices)
  const roadOf = async (pendingRelations: ReadonlySet<string>) =>
    (await Effect.runPromise(planStructure({ ...params, pendingRelations }))).road
  expect(await roadOf(new Set())).toBe('none')
  expect(await roadOf(new Set(['clients']))).toBe('rebuild')
})

describe('a text that becomes a duration', () => {
  const lasting = table([HOURS, { ...NOTE, type: 'duration' }])
  const beside = table([HOURS, { ...NOTE, type: 'duration' }, { ...NOTE, id: 3, name: 'extra' }])

  test.each([
    ['alone', lasting],
    ['beside an added field', beside],
  ])('written as clock text becomes its seconds, %s', async (_case, edited) => {
    const db = seeded('01:30')
    expect((await planOf(db, edited)).refusals).toEqual([])
    await start(db, edited)
    expect(row(db)).toMatchObject({ hours: 3, note: 5400 })
  })

  test('any other type a text can become is given beside an added field too', async () => {
    const db = seeded('12')
    await start(db, table([HOURS, { ...NOTE, type: 'integer' }, { ...NOTE, id: 3, name: 'extra' }]))
    expect(row(db)).toMatchObject({ note: 12 })
  })

  test('is refused, naming the row, when it is any other text', async () => {
    const db = seeded('an hour')
    const [refusal] = (await planOf(db, beside)).refusals
    expect(refusal).toContain('"an hour"')
    await expect(start(db, beside)).rejects.toThrow(refusal as string)
    expect(row(db)).toMatchObject({ note: 'an hour' })
  })
})

const checksOf = (ddl: string): string => ddl.slice(ddl.indexOf('CONSTRAINT')).replaceAll('"', '')

describe('ddlAfterRenames', () => {
  const CHECKED = `CREATE TABLE invoices (id INTEGER PRIMARY KEY, note TEXT, "order" TEXT,
    noted TEXT DEFAULT 'note', CONSTRAINT c1 CHECK (note IN ('note', 'it''s note') AND "note" <> ''),
    CHECK ("order" <> note))`

  test.each([
    ['note', 'remark'],
    ['order', 'rank'],
    ['note', 'group'],
  ])('reads %s renamed to %s as SQLite writes it', (from, to) => {
    const db = new Database(':memory:')
    db.run('PRAGMA legacy_alter_table = ON')
    db.run(CHECKED)
    db.run(`ALTER TABLE invoices RENAME COLUMN "${from}" TO "${to}"`)
    const { sql } = db.query("SELECT sql FROM sqlite_master WHERE name = 'invoices'").get() as {
      sql: string
    }
    expect(checksOf(ddlAfterRenames(CHECKED, new Map([[from, to]])))).toBe(checksOf(sql))
    db.close()
  })

  test('changes nothing without a rename', () => {
    expect(ddlAfterRenames(CHECKED, new Map())).toBe(CHECKED)
  })
})
