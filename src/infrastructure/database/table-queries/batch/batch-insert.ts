/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { getBaseTableName } from '@/infrastructure/database/lookup/lookup-view-generators'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { givenEntries } from '../mutation-helpers/column-value-encoding'
import {
  buildInsertClauses,
  INSERTED_ID_COLUMN,
  insertAndResolveRow,
  POSTGRES_INSERT_RETURNING,
} from '../mutation-helpers/create-record-helpers'
import {
  tenantRelation,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import type { InsertEncoding } from './batch-helpers'
import type { PerEngine } from '@/infrastructure/database/sql/dialect-sql-strategy'

/**
 * A batch create as a few multi-row INSERTs instead of one INSERT per record.
 *
 * Inserting record by record cost three to four statements a record — the
 * INSERT, and on a view-backed table (one carrying a lookup, rollup or count)
 * the id resolution and a re-read of the row from the view — so a batch of 100
 * issued about 400 statements while it held the transaction. Each of those is a
 * question about the whole batch, so each is now asked once per INSERT: one
 * `INSERT … VALUES (…), (…) RETURNING …`, then at most one read of the rows it
 * wrote, by their ids, from the table as a reader sees it (the computed columns
 * of exactly those rows, nothing else). The same statements for 1 record as for
 * 100.
 *
 * Nothing else moves: the INSERT still goes through the table (the view's
 * `INSTEAD OF INSERT` trigger on a view-backed table), so defaults, ids,
 * formulas and every constraint are applied by the database exactly as before;
 * one statement fails as a whole, so the batch stays all-or-nothing; and the
 * rows come back in the order they were given.
 */

type Row = Readonly<Record<string, unknown>>

/**
 * The most bound values one INSERT carries: under SQLite's default limit
 * (32,766) and PostgreSQL's (65,535). Each written value binds exactly one.
 */
const VALUES_PER_INSERT = 30_000

/** The most rows one INSERT carries, whatever their width. */
const ROWS_PER_INSERT = 500

/** Rows that write the same columns, inserted by the same statement. */
interface InsertGroup {
  readonly columns: readonly string[]
  readonly rows: readonly Row[]
}

/** The columns a row writes, in a fixed order so rows of one group line up. */
const columnsOf = (fields: Row): readonly string[] =>
  givenEntries(fields)
    .map(([column]) => column)
    .toSorted()

/**
 * The batch as INSERT groups: consecutive rows writing the same columns, cut at
 * the per-statement limits. Grouping only CONSECUTIVE rows keeps the insertion
 * order — and so the ids a serial key hands out — the order of the batch.
 */
export const insertGroups = (rows: readonly Row[]): readonly InsertGroup[] =>
  rows.reduce<readonly InsertGroup[]>((groups, row) => {
    const columns = columnsOf(row)
    const last = groups.at(-1)
    const perInsert = Math.min(
      ROWS_PER_INSERT,
      Math.max(1, Math.floor(VALUES_PER_INSERT / Math.max(1, columns.length)))
    )
    const joins =
      last !== undefined &&
      columns.length > 0 &&
      last.rows.length < perInsert &&
      last.columns.join(',') === columns.join(',')
    return joins
      ? [...groups.slice(0, -1), { columns, rows: [...last.rows, row] }]
      : [...groups, { columns, rows: [row] }]
  }, [])

/** `(v1, v2, …)` for one row, its values in the group's column order. */
const valuesOf = (
  target: { readonly dialect: TenantDialect; readonly tableName: string },
  columns: readonly string[],
  row: Row,
  { arrayColumnTypes, encrypted }: InsertEncoding
): Readonly<SQL> => {
  const ordered = Object.fromEntries(columns.map((column) => [column, row[column]] as const))
  const { valuesClause } = buildInsertClauses(target, ordered, arrayColumnTypes, encrypted)
  return sql`(${valuesClause as SQL})`
}

/** Index rows by their id, as text. */
const byId = (rows: readonly Row[]): ReadonlyMap<string, Row> =>
  new Map(rows.map((row) => [String(row['id']), row] as const))

/** `id IN (…)` over a list of ids, each bound. */
const idList = (rows: readonly Row[]): Readonly<SQL> =>
  sql.join(
    rows.map((row) => sql`${row['id']}`),
    sql.raw(', ')
  )

/**
 * The rows the INSERT wrote, read once by their ids, in the order given.
 * A row the read does not find stays `undefined`, as one that was not created.
 */
const readByIds = async (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  returned: readonly Row[]
): Promise<readonly (Row | undefined)[]> => {
  const read = byId(
    await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT * FROM ${tenantRelation(dialect, tableName)} WHERE id IN (${idList(returned)})`
    )
  )
  return returned.map((row) => read.get(String(row['id'])))
}

/**
 * SQLite: the rows the INSERT wrote, read once, in the order given.
 *
 * SQLite emits `RETURNING` rows in no promised order, and on a view-backed
 * table with no id at all (the trigger cannot set one on its `NEW` row), so the
 * rows are found through the table that stores them: within this write
 * transaction SQLite serialises writers and each new row takes the next rowid,
 * so the last `count` stored rows are the ones the INSERT just wrote, and their
 * rowids give the order the VALUES list inserted them in.
 *
 * On a plain table `RETURNING` did hand back the ids, so the last rows are also
 * taken among those ids only: a row something else added to the same table
 * while the statement ran (a trigger's) is never read in place of one of the
 * batch's. The read answers exactly `count` positions, `undefined` where the
 * table as a reader sees it holds no row for a stored one, so a row that is
 * missing never shifts the rows after it onto another position.
 */
const readLastInserted = async (
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  stored: { readonly ids: readonly Row[] | undefined; readonly count: number }
): Promise<readonly (Row | undefined)[]> => {
  const storedIn = stored.ids === undefined ? getBaseTableName(tableName) : tableName
  const among = stored.ids === undefined ? sql`` : sql` WHERE id IN (${idList(stored.ids)})`
  const insertedId = sql.identifier('inserted_id')
  const insertedOrder = sql.identifier('inserted_order')
  const inserted = sql`SELECT id AS ${insertedId}, rowid AS ${insertedOrder} FROM ${tenantTarget(dialect, storedIn)}${among} ORDER BY rowid DESC LIMIT ${stored.count}`
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT v.* FROM (${inserted}) b LEFT JOIN ${tenantRelation(dialect, tableName, sql.raw('v'))} ON v.id = b.${insertedId} ORDER BY b.${insertedOrder}`
  )
  return rows.map((row) => (row['id'] === null || row['id'] === undefined ? undefined : row))
}

/**
 * PostgreSQL: the returned rows, which reflect a plain table's `BEFORE`
 * triggers (formulas, stamps), in the VALUES order — no further statement. The
 * order is the executor's: an INSERT never runs in parallel, and it inserts and
 * returns one row of the VALUES list at a time, in the list's order. On a
 * view-backed table the trigger wrote each base id into its `NEW` row and into
 * the setting returned as {@link INSERTED_ID_COLUMN}, but left the computed
 * columns blank, so the rows are read once by id.
 */
const postgresRowsAsWritten = async (
  on: TenantTransactionOn,
  tableName: string,
  returned: readonly Row[]
): Promise<readonly (Row | undefined)[]> => {
  const viewBacked = returned.some(
    (row) =>
      typeof row[INSERTED_ID_COLUMN] === 'string' &&
      row['id'] !== null &&
      row[INSERTED_ID_COLUMN] === String(row['id'])
  )
  const rows = returned.map(({ [INSERTED_ID_COLUMN]: _setting, ...row }) => row)
  return viewBacked ? readByIds(on, tableName, rows) : rows
}

/**
 * SQLite: `RETURNING` reports rows before their `AFTER` triggers ran, in no
 * promised order, and without an id on a view-backed table; the rows are read
 * once, see {@link readLastInserted}. A table without an `id` column (a
 * composite key) keeps the returned rows.
 */
const sqliteRowsAsWritten = async (
  on: TenantTransactionOn,
  tableName: string,
  returned: readonly Row[]
): Promise<readonly (Row | undefined)[]> => {
  if (returned.some((row) => !('id' in row))) return returned
  const viewBacked = returned.every((row) => row['id'] === null)
  return readLastInserted(on, tableName, {
    ids: viewBacked ? undefined : returned,
    count: returned.length,
  })
}

/** How each engine's multi-row INSERT returns its rows, and which rows it inserts one by one. */
interface EngineInsert {
  readonly returning: Readonly<SQL>
  readonly rowsAsWritten: (
    on: TenantTransactionOn,
    tableName: string,
    returned: readonly Row[]
  ) => Promise<readonly (Row | undefined)[]>
  /** Whether rows writing these columns are inserted one by one. */
  readonly oneByOne: (columns: readonly string[]) => boolean
}

/**
 * A row writing no column is inserted one by one on both (`DEFAULT VALUES`
 * takes one row); on SQLite, so is a row naming its own id, whose rowid need
 * not be the next one {@link readLastInserted} relies on.
 */
const ENGINE_INSERT: PerEngine<EngineInsert> = {
  postgres: {
    returning: POSTGRES_INSERT_RETURNING,
    rowsAsWritten: postgresRowsAsWritten,
    oneByOne: (columns) => columns.length === 0,
  },
  sqlite: {
    returning: sql`*`,
    rowsAsWritten: sqliteRowsAsWritten,
    oneByOne: (columns) => columns.length === 0 || columns.includes('id'),
  },
}

/** One row's own INSERT, as a single create writes it. */
const insertOne = async (
  on: TenantTransactionOn,
  tableName: string,
  row: Row,
  { arrayColumnTypes, encrypted }: InsertEncoding
): Promise<Row | undefined> => {
  const clauses = buildInsertClauses(
    { dialect: on.dialect, tableName },
    row,
    arrayColumnTypes,
    encrypted
  )
  const written = await insertAndResolveRow(on, tableName, clauses)
  return Object.keys(written).length === 0 ? undefined : written
}

/** One group's multi-row INSERT and its rows as written, in the group's order. */
const insertGroup = async (
  on: TenantTransactionOn,
  tableName: string,
  group: InsertGroup,
  encoding: InsertEncoding
): Promise<readonly (Row | undefined)[]> => {
  const engine = on.dialect.sql.byEngine(ENGINE_INSERT)
  if (engine.oneByOne(group.columns)) {
    return group.rows.reduce<Promise<readonly (Row | undefined)[]>>(
      async (written, row) => [...(await written), await insertOne(on, tableName, row, encoding)],
      Promise.resolve([])
    )
  }
  const { columnsClause } = buildInsertClauses(
    { dialect: on.dialect, tableName },
    Object.fromEntries(group.columns.map((column) => [column, group.rows[0]?.[column]] as const)),
    encoding.arrayColumnTypes,
    encoding.encrypted
  )
  const values = sql.join(
    group.rows.map((row) =>
      valuesOf({ dialect: on.dialect, tableName }, group.columns, row, encoding)
    ),
    sql.raw(', ')
  )
  const returned = await executeRawOn(
    on.dialect.kind,
    on.tx,
    sql`INSERT INTO ${tenantTarget(on.dialect, tableName)} (${columnsClause as SQL}) VALUES ${values} RETURNING ${engine.returning}`
  )
  return engine.rowsAsWritten(on, tableName, returned)
}

/**
 * Insert every row of a batch, a few rows per statement, and answer each row
 * as written — at the row's position, `undefined` where none came back.
 * Groups run one after another on the transaction's one connection.
 */
export const insertBatchRows = async (
  on: TenantTransactionOn,
  tableName: string,
  rows: readonly Row[],
  encoding: InsertEncoding
): Promise<readonly (Row | undefined)[]> =>
  insertGroups(rows).reduce<Promise<readonly (Row | undefined)[]>>(
    async (written, group) => [
      ...(await written),
      ...(await insertGroup(on, tableName, group, encoding)),
    ],
    Promise.resolve([])
  )
