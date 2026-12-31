/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { tableHasIdColumn } from '@/domain/models/app/tables/id-column-service'
import { needsAutomaticIdColumn } from '@/infrastructure/database/table-operations/column-generators'
import { resolveTargets } from './command-search-fts'
import {
  pgFtsIndexName,
  pgFtsIndexStatement,
  pgSearchVectorExpression,
  sqliteFtsBackfillStatements,
  sqliteFtsStatements,
  sqliteFtsTriggerIsKeyed,
} from './command-search-fts-ddl'
import type { Table } from '@/domain/models/app/tables'

/**
 * `tableHasIdColumn` gates whether a table gets a command-palette FTS mirror,
 * and it is guarding a WRITE path, not a read one.
 *
 * SQLite compiles a trigger body when the triggering statement is prepared
 * rather than when the trigger is created, so building the mirror for a table
 * with no `id` column would create a trigger reading `new."id"` without
 * complaint — and then fail every INSERT into that table with `no such column:
 * new.id`. A missing search index is invisible; broken writes are not.
 *
 * The predicate restates a rule whose authority is `needsAutomaticIdColumn`,
 * because importing that function into the schema reconciler would introduce a
 * module cycle that crashes the boot (`ReferenceError: INTRINSIC_ID_COLUMN is
 * not defined`). This file is where the two are held together: the last test
 * asserts they agree on every shape, so the restatement cannot silently drift.
 */

/** A table with the given fields and optional primary key, minimally typed. */
const tableWith = (
  fields: ReadonlyArray<{ readonly name: string; readonly type: string }>,
  primaryKey?: { readonly type: string; readonly fields?: readonly string[] }
): Table => ({ name: 'notes', fields, ...(primaryKey ? { primaryKey } : {}) }) as unknown as Table

/** The primary-key field list `create-table-sql` derives, for parity checking. */
const primaryKeyFieldsOf = (table: Table): readonly string[] =>
  table.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []

const TEXT = 'single-line-text'

describe('tableHasIdColumn', () => {
  test('an ordinary table has one — the DDL layer adds `id` automatically', () => {
    expect(tableHasIdColumn(tableWith([{ name: 'title', type: TEXT }]))).toBe(true)
  })

  test('a declared `id` field counts', () => {
    expect(
      tableHasIdColumn(
        tableWith([
          { name: 'id', type: TEXT },
          { name: 'title', type: TEXT },
        ])
      )
    ).toBe(true)
  })

  test('a composite primary key over OTHER fields has none — the automatic id is suppressed', () => {
    expect(
      tableHasIdColumn(
        tableWith(
          [
            { name: 'tenant_id', type: TEXT },
            { name: 'user_id', type: TEXT },
            { name: 'title', type: TEXT },
          ],
          { type: 'composite', fields: ['tenant_id', 'user_id'] }
        )
      )
    ).toBe(false)
  })

  test('a composite primary key that INCLUDES id still has one', () => {
    expect(
      tableHasIdColumn(
        tableWith([{ name: 'title', type: TEXT }], {
          type: 'composite',
          fields: ['id', 'tenant_id'],
        })
      )
    ).toBe(true)
  })

  test('a non-composite primary key does not suppress the automatic id', () => {
    // `primaryKey.field` names the key column, but only the COMPOSITE form
    // removes the intrinsic `id` — `create-table-sql` reads `fields`, not
    // `field`, when deciding.
    expect(tableHasIdColumn(tableWith([{ name: 'title', type: TEXT }], { type: 'uuid' }))).toBe(
      true
    )
  })

  test('agrees with `needsAutomaticIdColumn`, the rule it restates', () => {
    const shapes: readonly Table[] = [
      tableWith([{ name: 'title', type: TEXT }]),
      tableWith([
        { name: 'id', type: TEXT },
        { name: 'title', type: TEXT },
      ]),
      tableWith([{ name: 'title', type: TEXT }], { type: 'uuid' }),
      tableWith([{ name: 'title', type: TEXT }], {
        type: 'composite',
        fields: ['id', 'tenant_id'],
      }),
      tableWith([{ name: 'title', type: TEXT }], { type: 'composite', fields: ['tenant_id'] }),
      tableWith([{ name: 'id', type: TEXT }], { type: 'composite', fields: ['tenant_id'] }),
      tableWith([{ name: 'title', type: TEXT }], { type: 'composite' }),
    ]

    // `id` exists when the DDL layer would add it, OR when the config declares
    // a field of that name — which is exactly what the predicate claims.
    shapes.forEach((table) => {
      const authority =
        needsAutomaticIdColumn(table, primaryKeyFieldsOf(table)) ||
        table.fields.some((field) => field.name === 'id')
      expect(tableHasIdColumn(table)).toBe(authority)
    })
  })
})

/**
 * The Postgres palette index for a view-backed table (one carrying a lookup,
 * rollup or count) must be BUILT on `<t>_base`: Postgres refuses an index on a
 * view, and inside the single reconciliation transaction that refusal would
 * abort every target after it. The NAME stays derived from the relation the
 * palette queries, so an existing deployment's index keeps its identity.
 */
/** A named table with loosely typed fields, for the index-target tests. */
const named = (name: string, fields: ReadonlyArray<Readonly<Record<string, unknown>>>): Table =>
  ({ id: 1, name, fields }) as unknown as Table

describe('command-palette index target', () => {
  const plain = named('notes', [{ id: 1, name: 'title', type: TEXT }])
  const viewBacked = named('enrolments', [
    { id: 1, name: 'student', type: TEXT },
    {
      id: 2,
      name: 'programme',
      type: 'relationship',
      relatedTable: 'programmes',
      relationType: 'many-to-one',
    },
    {
      id: 3,
      name: 'programme_title',
      type: 'lookup',
      relationshipField: 'programme',
      relatedField: 'title',
    },
  ])

  test('a plain table is queried and indexed under one name', () => {
    expect(resolveTargets([plain])).toEqual([
      { queriedRelation: 'notes', physicalTable: 'notes', columns: ['title'] },
    ])
  })

  test('a view-backed table is queried through the view and indexed on its base table', () => {
    expect(resolveTargets([viewBacked])).toEqual([
      { queriedRelation: 'enrolments', physicalTable: 'enrolments_base', columns: ['student'] },
    ])
  })

  test('the index statement builds on the physical table under the queried name', () => {
    const [target] = resolveTargets([viewBacked])
    const statement = pgFtsIndexStatement(target!)
    expect(statement).toContain(`"${pgFtsIndexName('enrolments', ['student'])}"`)
    expect(statement).toContain('ON "enrolments_base" USING GIN')
    expect(statement).not.toContain('ON "enrolments" ')
  })

  test('a table with nothing searchable gets no target', () => {
    expect(resolveTargets([named('counts', [{ id: 1, name: 'total', type: 'integer' }])])).toEqual(
      []
    )
  })
})

/** A notes table with its mirror built and seeded, and a word search over the mirror. */
const build = (idColumn: string, idIsRowid: boolean) => {
  const db = new Database(':memory:')
  db.run(`CREATE TABLE notes (${idColumn}, title TEXT)`)
  db.run(`INSERT INTO notes (id, title) VALUES (1, 'Quarterly review'), (2, 'Budget draft')`)
  const input = {
    queriedRelation: 'notes',
    physicalTable: 'notes',
    columns: ['title'],
    idIsRowid,
  }
  ;[...sqliteFtsStatements(input), ...sqliteFtsBackfillStatements(input)].forEach((statement) =>
    db.run(statement)
  )
  const find = (word: string): readonly string[] =>
    (
      db
        .query(`SELECT record_id FROM "fts__notes" WHERE "fts__notes" MATCH ? ORDER BY record_id`)
        .all(`"${word}"*`) as { record_id: string }[]
    ).map((row) => row.record_id)
  return { db, find }
}

/**
 * The SQLite mirror, run for real: each key kind keeps the index in step with
 * the table, and every statement its triggers run reaches the entry by key.
 */
describe('SQLite command-palette mirror', () => {
  const cases = [
    ['an integer id', 'id INTEGER PRIMARY KEY', true],
    ['a text id', 'id TEXT PRIMARY KEY', false],
  ] as const

  cases.forEach(([label, idColumn, idIsRowid]) => {
    test(`keeps the index in step through an edit and a delete, on ${label}`, () => {
      const { db, find } = build(idColumn, idIsRowid)
      expect(find('budget')).toEqual(['2'])
      db.run(`UPDATE notes SET title = 'Annual budget' WHERE id = 1`)
      expect(find('quarterly')).toEqual([])
      expect(find('budget')).toEqual(['1', '2'])
      db.run(`DELETE FROM notes WHERE id = 2`)
      expect(find('budget')).toEqual(['1'])
      db.run(`INSERT INTO notes (id, title) VALUES (3, 'Budget plan')`)
      expect(find('budget')).toEqual(['1', '3'])
      db.close()
    })

    test(`plans every trigger statement by key, on ${label}`, () => {
      const { db } = build(idColumn, idIsRowid)
      const triggers = db
        .query(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'notes'`)
        .all() as { sql: string }[]
      const statements = triggers.flatMap((trigger) =>
        trigger.sql
          .slice(trigger.sql.indexOf('BEGIN') + 5, trigger.sql.lastIndexOf('END'))
          .split(';')
          .map((statement) => statement.replace(/\b(?:new|old)\."id"/g, '1').trim())
          .filter((statement) => statement.length > 0)
      )
      const fullScans = statements.flatMap((statement) =>
        (
          db
            .query(`EXPLAIN QUERY PLAN ${statement.replace(/\b(?:new|old)\."\w+"/g, '1')}`)
            .all() as {
            detail: string
          }[]
        )
          .map((row) => row.detail)
          .filter(
            (detail) => detail.startsWith('SCAN ') && !/VIRTUAL TABLE INDEX \d+:\S/.test(detail)
          )
      )
      expect(statements.length).toBeGreaterThan(0)
      expect(fullScans).toEqual([])
      db.close()
    })
  })

  test('recognises a mirror an earlier binary built, which deleted by record_id', () => {
    expect(
      sqliteFtsTriggerIsKeyed(`DELETE FROM "fts__notes" WHERE record_id = CAST(old."id" AS TEXT);`)
    ).toBe(false)
  })
})

describe('the search expression of a column a postgres block types', () => {
  test('an app without a typed column gets the expression and index name main writes', () => {
    expect(pgSearchVectorExpression(['title', 'body'])).toBe(
      `to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("body", ''))`
    )
    expect(pgFtsIndexName('notes', ['title', 'body'])).toBe('cs_fts_notes_936411b7')
  })

  test('a typed column alone is cast to text, and names a different index', () => {
    expect(pgSearchVectorExpression(['title', 'ref'], [], ['ref'])).toBe(
      `to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("ref"::text, ''))`
    )
    expect(pgFtsIndexName('notes', ['title', 'ref'], [], ['ref'])).not.toBe(
      pgFtsIndexName('notes', ['title', 'ref'])
    )
  })
})
