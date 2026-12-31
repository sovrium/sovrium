/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read of a calendar's days, as `SQL Read Shape` holds it
 * (`check-sql-read-shape.ts`, the seam its header names): the two statements
 * `readDayWindow` runs (`src/infrastructure/database/table-queries/crud/crud-day-window.ts`),
 * compiled for every table of the corpus with a `date` or `datetime` field, on
 * both dialects.
 *
 * Both statements open on the same `WITH`: the days as a `VALUES` list
 * declared with a column list, and the (record, day) pairs, numbered in day
 * order (`ROW_NUMBER() OVER (PARTITION BY day …)`), chosen from the stored rows
 * the coverage filter keeps and joined to the days on "covers this day", a
 * join with no key. The first statement then projects the kept records from
 * the table's relation; the second counts each day, the kept pairs and the
 * window's total, reading the pairs alone.
 *
 * Which rule holds each read:
 *
 * - the pairing and its coverage filter: rules 1 to 4. The pairs read the
 *   STORED rows (`storedRowsRelation`, as a list chooses its window), so a
 *   pairing that falls back onto the view reads it a second time and flags;
 *   each relationship of that relation is joined once; the two CTEs and the
 *   join to the days are placed by the reader's two extensions (a CTE declared
 *   with a column list, a CTE joined without a key equality), anything else
 *   unplaced still flags; both dialects read the same relations;
 * - the ranked window (`ROW_NUMBER` over the pairs): rule 3, it reads the CTE;
 * - the counts (the second statement): rules 1, 3 and 4, and no view at all;
 * - the projection of the kept records (the first statement's outer `FROM`):
 *   rule 6, the table's OWN view read at most once, for the kept ids only
 *   ({@link CompiledRead.ownView}); a table with no view reads its stored rows.
 *
 * No database: `readDayWindow` runs on a client ({@link compileOnFakeClient})
 * that answers the catalog questions it asks (a table's columns) from the
 * decoded table and records the two statements; any other statement THROWS, so
 * a third statement, or a catalog question asked differently, stops the census
 * instead of passing it. The per-process column cache it fills is reset after
 * each compile. The client answers every road a read reaches the driver by, so
 * the census holds both shapes of the read: through a transaction and on the
 * shared client with the statements batched on one snapshot
 * (`readInOneSnapshot`, ADR-074 D6).
 *
 * Not covered: a read with a masked lookup or a word search (both keep the
 * pairing on the view, as a list page's guards do), a computed day field, and
 * the bound values themselves.
 */

import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { shouldUseView } from '@/infrastructure/database/lookup/lookup-view-generators'
import { resetTableColumnCache } from '@/infrastructure/database/sql/dialect-introspection'
import { readDayWindow } from '@/infrastructure/database/table-queries/crud/crud-day-window'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { CompiledRead, CorpusApp, ReadSource } from './check-sql-read-shape'
import type {
  DayFieldKind,
  DayWindowQuery,
} from '@/application/ports/repositories/tables/day-window-read'
import type { Table } from '@/domain/models/app/tables'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

type Dialect = 'sqlite' | 'postgres'

/** The field types a calendar places a record by, and how. */
const DAY_FIELD_KINDS: ReadonlyMap<string, DayFieldKind> = new Map([
  ['date', 'day'],
  ['datetime', 'instant'],
])

/** Three days, as the use case names them for a field of `kind`. */
const DAYS = ['2026-03-10', '2026-03-11', '2026-03-12'] as const
const daysOf = (kind: DayFieldKind): DayWindowQuery['days'] =>
  DAYS.map((day) =>
    kind === 'day'
      ? { day, from: day, until: day }
      : { day, from: `${day}T00:00:00.000Z`, until: `${day}T23:59:59.999Z` }
  )

const kind = (field: { readonly type: string }): DayFieldKind =>
  DAY_FIELD_KINDS.get(field.type) ?? 'instant'

/** The query a calendar over `table` asks: its first day field, then its second as the end. */
export const dayWindowQueryOf = (
  table: Table,
  tables: readonly Table[] | undefined
): DayWindowQuery | undefined => {
  const [start, end] = table.fields.filter((field) => DAY_FIELD_KINDS.has(field.type))
  if (start === undefined) return undefined
  return {
    tableName: table.name,
    start: { field: start.name, kind: kind(start) },
    ...(end === undefined ? {} : { end: { field: end.name, kind: kind(end) } }),
    days: daysOf(kind(start)),
    keep: { kind: 'first', perDay: 3 },
    ...(tables === undefined ? {} : { tables }),
  }
}

/** A statement as the driver receives it, in the placeholders of `dialect`. */
const textOf = (dialect: Dialect, statement: Readonly<SQL>): string =>
  (dialect === 'postgres' ? new PgDialect() : new SQLiteDialect()).sqlToQuery(statement as SQL).sql

/** The catalog's answer for `table`: its stored columns, as either engine spells a row. */
const catalogRows = (table: Table): readonly Record<string, unknown>[] =>
  ['id', 'created_at', 'updated_at', 'deleted_at', ...table.fields.map((f) => f.name)].map(
    (name) => ({
      name,
      type: 'TEXT',
      notnull: 0,
      dflt_value: null,
      column_name: name,
      data_type: 'text',
      is_nullable: 'YES',
      column_default: null,
    })
  )

const CATALOG = /pragma_table_xinfo|information_schema\.columns/

/**
 * The statements `read` sends on `dialect`, with no database. A catalog
 * question is answered from `table`; a statement `own` matches is recorded and
 * answered with no rows; anything else throws, naming `what`. The client takes
 * a statement on every road the engine sends one by: on itself (`all`,
 * `execute`), inside a transaction, or as a batch read on one snapshot
 * (`$readInOneSnapshot`), so a read moving between them records the same text.
 */
export const compileOnFakeClient = async (
  table: Table,
  dialect: Dialect,
  options: { readonly what: string; readonly own: RegExp },
  read: (db: PortableDb) => Effect.Effect<unknown, unknown>
): Promise<readonly string[]> => {
  const statements: string[] = []
  const answer = (statement: Readonly<SQL>): readonly Record<string, unknown>[] => {
    const text = textOf(dialect, statement)
    if (CATALOG.test(text)) return catalogRows(table)
    if (options.own.test(text)) {
      statements.push(text)
      return []
    }
    throw new Error(
      `SQL Read Shape: ${options.what} sent a statement the census does not know: ${text}`
    )
  }
  const runner = { all: answer, execute: answer }
  const db = {
    ...runner,
    transaction: <T>(body: (tx: PortableTx) => Promise<T>) => body(runner as PortableTx),
    $readInOneSnapshot: async (batch: readonly Readonly<SQL>[]) => batch.map(answer),
  } as unknown as PortableDb
  try {
    await Effect.runPromise(read(db))
  } finally {
    resetTableColumnCache()
  }
  return statements
}

/**
 * The statements `readDayWindow` sends for `query` on `dialect`, with no
 * database: its own statements each open on `WITH` (see {@link compileOnFakeClient}).
 */
export const compileDayWindow = (
  table: Table,
  query: DayWindowQuery,
  dialect: Dialect
): Promise<readonly string[]> =>
  compileOnFakeClient(table, dialect, { what: 'the day window', own: /^\s*WITH\b/i }, (db) =>
    readDayWindow(db, beyondOrganizations(dialectOf(dialect)), query)
  )

/** The two statements of each table's day window in `app`, labelled. */
const compileApp = async (app: CorpusApp, dialect: Dialect): Promise<readonly CompiledRead[]> => {
  const reads = await Promise.all(
    app.tables.map(async (table): Promise<readonly CompiledRead[]> => {
      const query = dayWindowQueryOf(table, app.tables)
      if (query === undefined) return []
      const statements = await compileDayWindow(table, query, dialect)
      const [rows, figures] = statements
      if (statements.length !== 2 || rows === undefined || figures === undefined) {
        throw new Error(
          `SQL Read Shape: the day window of ${table.name} sent ${statements.length} statement(s), not 2`
        )
      }
      const ownView = shouldUseView(table) ? sanitizeTableName(table.name) : undefined
      return [
        {
          label: `day window ${table.name}`,
          sql: rows,
          fallbacks: [],
          ...(ownView === undefined ? {} : { ownView }),
        },
        { label: `day counts ${table.name}`, sql: figures, fallbacks: [] },
      ]
    })
  )
  return reads.flat()
}

export const DAY_WINDOW: ReadSource = { id: 'day-window', compile: compileApp }

/** A day-window canary: one statement, the view it may project, and why it must flag. */
export interface DayWindowCanaryInput {
  readonly name: string
  readonly app: CorpusApp
  readonly sql: string
  readonly ownView: string | undefined
  readonly why: string
}

/**
 * End to end, on the first table of `corpus` with a view and a day field, per
 * dialect, two statements that must flag: the day window with the app's tables
 * withheld, so the pairing falls back onto the view (the regression rule 6
 * exists for), and the real statement with its projection undeclared (the
 * reader no longer sees the view the projection reads).
 */
export const dayWindowCanaryInputs = async (
  corpus: readonly CorpusApp[]
): Promise<readonly DayWindowCanaryInput[]> => {
  const app = corpus.find((a) =>
    a.tables.some((t) => shouldUseView(t) && dayWindowQueryOf(t, a.tables) !== undefined)
  )
  const table = app?.tables.find(
    (t) => shouldUseView(t) && dayWindowQueryOf(t, app.tables) !== undefined
  )
  if (app === undefined || table === undefined) {
    throw new Error('SQL Read Shape: no table of the corpus has a view and a day field to probe')
  }
  const ownView = sanitizeTableName(table.name)
  const inputs: DayWindowCanaryInput[] = []
  for (const dialect of ['sqlite', 'postgres'] as const) {
    const withheld = dayWindowQueryOf(table, undefined)
    const full = dayWindowQueryOf(table, app.tables)
    if (withheld === undefined || full === undefined) continue
    const [onTheView = ''] = await compileDayWindow(table, withheld, dialect)
    const [real = ''] = await compileDayWindow(table, full, dialect)
    inputs.push(
      {
        name: `${app.name} day window ${table.name} (${dialect}) paired on its view`,
        app,
        sql: onTheView,
        ownView,
        why: 'A day window that pairs its records on the view, not the stored rows, passes.',
      },
      {
        name: `${app.name} day window ${table.name} (${dialect}) without its projection`,
        app,
        sql: real,
        ownView: undefined,
        why: 'The reader no longer sees the view a day window projects its records from.',
      }
    )
  }
  return inputs
}
