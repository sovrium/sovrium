/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a run's journalled record write lives in the database, and how its
 * columns are read and written back, for the journal and its undo
 * (`automation-run-write-undo.ts`).
 *
 * A record is READ where the records API reads it (the table, or the view over
 * a table with lookup, rollup or count fields), so a computed value is read
 * too, and WRITTEN where it is stored: the table's physical relation
 * (`getPhysicalTableName`: `Open Deals` is `open_deals`, a view-backed table's
 * rows are in `<name>_base`). Every name is resolved from the app's validated
 * schema or read back from the database's own catalogue.
 *
 * Values are read so that two different stored values never read the same.
 * On PostgreSQL a timestamp, a date, a time, an interval and a numeric are
 * read as their text, since the driver hands a timestamp back as a `Date`,
 * which keeps milliseconds of a value stored in microseconds. They are written
 * back from that text with a cast to the column's type. SQLite hands every
 * value back as it stores it.
 */

import { sql, type SQL } from 'drizzle-orm'
import { isReadonlyComputedFieldType } from '@/domain/models/app/tables/fields/field'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { bindJsonbOn } from '@/infrastructure/database/sql/sql-utils'
import { encodeColumnValue } from '@/infrastructure/database/table-queries/mutation-helpers/column-value-encoding'
import { databaseTableName } from '@/infrastructure/database/table-queries/statement/validation'
import type { Table } from '@/domain/models/app/tables'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** One column of a relation as the catalogue reports it. */
export interface StoredColumn {
  /** `information_schema.columns.data_type` on PostgreSQL, the declared type on SQLite. */
  readonly type: string
  /** A generated column: the database computes it, nothing writes it. */
  readonly generated: boolean
}

/** Where one app table is read and written. */
export interface RunWriteRelation {
  /** The app's name of the table, as the journal and the run's error name it. */
  readonly tableName: string
  /** The relation holding its rows: what is locked and written. */
  readonly physical: string
  /** The relation the records API reads: the table, or the view over it. */
  readonly readName: string
  /** The fields the engine computes (formulas, lookups, rollups, counts, AI outputs): never written. */
  readonly computed: ReadonlySet<string>
}

/** The tables a resolution reads: the app's, by name and fields. */
export type RunWriteTables = readonly Table[] | undefined

/** Where `tableName` of the app is read and written, or `undefined` when the app has no such table. */
export const resolveRunWriteRelation = (
  tables: RunWriteTables,
  tableName: string
): RunWriteRelation | undefined => {
  const table = tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return undefined
  return {
    tableName,
    physical: getPhysicalTableName(table),
    readName: databaseTableName(table.name),
    computed: new Set(
      table.fields
        .filter(
          (field) => isReadonlyComputedFieldType(field.type) || isAiComputeFieldType(field.type)
        )
        .map((field) => field.name)
    ),
  }
}

/** PostgreSQL types read as text, and the cast that writes that text back. */
const PG_TEXT_READ_TYPES: Readonly<Record<string, string>> = {
  'timestamp with time zone': 'timestamptz',
  'timestamp without time zone': 'timestamp',
  date: 'date',
  'time with time zone': 'timetz',
  'time without time zone': 'time',
  interval: 'interval',
  numeric: 'numeric',
}

/** The columns of `relation`, by name, from the catalogue. */
export const storedColumnsOf = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  relation: string
): Promise<ReadonlyMap<string, StoredColumn>> => {
  if (dialect.kind === 'sqlite') {
    const rows = await executeRawOn(
      dialect.kind,
      runner,
      sql`SELECT name, type, hidden FROM pragma_table_xinfo(${relation})`
    )
    return new Map(
      rows.map((row) => [
        String(row['name']),
        { type: String(row['type'] ?? ''), generated: [2, 3].includes(Number(row['hidden'])) },
      ])
    )
  }
  const rows = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT column_name, data_type, is_generated FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ${relation}`
  )
  return new Map(
    rows.map((row) => [
      String(row['column_name']),
      { type: String(row['data_type']), generated: row['is_generated'] === 'ALWAYS' },
    ])
  )
}

/** The select list of a faithful read: PostgreSQL's lossy types as their text. */
const faithfulSelectList = (dialect: Dialect, columns: ReadonlyMap<string, StoredColumn>): SQL => {
  if (dialect.kind === 'sqlite' || columns.size === 0) return sql`*`
  return sql.join(
    [...columns].map(([name, column]) =>
      PG_TEXT_READ_TYPES[column.type] === undefined
        ? sql`${sql.identifier(name)}`
        : sql`CAST(${sql.identifier(name)} AS text) AS ${sql.identifier(name)}`
    ),
    sql`, `
  )
}

/**
 * One record as stored, read where the records API reads it, every column,
 * each value read so two different stored values never read the same (see the
 * module header). `undefined` when no row holds the id.
 */
export const readFaithfulRecord = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  relation: RunWriteRelation,
  recordId: string
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  const columns =
    dialect.kind === 'sqlite'
      ? new Map()
      : await storedColumnsOf(runner, dialect, relation.readName)
  const rows = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT ${faithfulSelectList(dialect, columns)} FROM ${sql.identifier(relation.readName)} WHERE id = ${recordId}`
  )
  return rows[0]
}

/** One record as the driver types it, for the change announced to live subscribers. */
export const readTypedRecord = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  relation: RunWriteRelation,
  recordId: string
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  const rows = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT * FROM ${sql.identifier(relation.readName)} WHERE id = ${recordId}`
  )
  return rows[0]
}

/**
 * Whether undo may write `column` of `relation`: a stored column of its
 * physical relation, neither generated nor computed by the engine.
 */
export const isRestorableColumn = (
  relation: RunWriteRelation,
  columns: ReadonlyMap<string, StoredColumn>,
  column: string
): boolean => {
  const stored = columns.get(column)
  return stored !== undefined && !stored.generated && !relation.computed.has(column)
}

/**
 * A journalled value bound back into its column. On PostgreSQL a JSON column
 * takes JSON (`CAST(CAST($n AS text) AS jsonb)`, never a quoted string), a
 * list column a list, and a value read as text is cast back to its type. On
 * SQLite a structured value is its JSON text, as the column stores it.
 */
export const restoredValueSql = (
  dialect: Dialect,
  column: StoredColumn | undefined,
  value: unknown
): Readonly<SQL> => {
  if (value === null || value === undefined) return sql`NULL`
  if (dialect.kind === 'sqlite') {
    // @effect-diagnostics effect/preferSchemaOverJson:off
    return typeof value === 'object' ? sql`${JSON.stringify(value)}` : sql`${value}`
  }
  return postgresValueSql(column?.type ?? '', value)
}

/** A non-null journalled value bound into a PostgreSQL column of type `type`. */
const postgresValueSql = (type: string, value: unknown): Readonly<SQL> => {
  if (type === 'jsonb' || type === 'json') return bindJsonbOn('postgres', value)
  const cast = PG_TEXT_READ_TYPES[type]
  // sql-literal: keyword -- a type name from the fixed map above, no caller value
  if (cast !== undefined) return sql`CAST(CAST(${String(value)} AS text) AS ${sql.raw(cast)})`
  return encodeColumnValue('postgres', value, type === 'ARRAY' ? 'ARRAY' : undefined)
}

/**
 * PostgreSQL key types, each with the type a record id is cast to before it is
 * compared: the column stays as it is, so its index answers. An integer key
 * takes a `bigint` (PostgreSQL compares the two within one index family).
 */
const PG_KEY_CASTS: Readonly<Record<string, string>> = {
  smallint: 'bigint',
  integer: 'bigint',
  bigint: 'bigint',
  text: 'text',
  'character varying': 'text',
  uuid: 'uuid',
}

/**
 * `column = id`, the record id cast to the column's type rather than the
 * column to text, which would read every row. SQLite needs no cast: a bound
 * value takes the column's affinity. A PostgreSQL key of another type is
 * compared as text.
 */
export const keyEqualsSql = (
  dialect: Dialect,
  column: { readonly name: string; readonly type: string },
  id: string
): Readonly<SQL> => {
  if (dialect.kind === 'sqlite') return sql`${sql.identifier(column.name)} = ${id}`
  const cast = PG_KEY_CASTS[column.type]
  return cast === undefined
    ? sql`CAST(${sql.identifier(column.name)} AS TEXT) = ${id}`
    : // sql-literal: keyword -- a type name from the fixed map above, no caller value
      sql`${sql.identifier(column.name)} = CAST(${id} AS ${sql.raw(cast)})`
}

/** A record a delete's cascade reaches: its table, its id, and its deletion stamp as text. */
export interface CascadeChild {
  readonly tableName: string
  readonly recordId: string
  readonly deletedAt: string | null
}

/**
 * The records the config deletes with record `recordId` of `tableName`
 * (`onDelete: 'cascade'` on a relationship to it), as their deletion stamps
 * stand now: what a delete's journal entry compares before and after its write.
 */
export const readCascadeChildren = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  tables: RunWriteTables,
  parent: { readonly tableName: string; readonly recordId: string }
): Promise<readonly CascadeChild[]> => {
  const links = (tables ?? []).flatMap((table) =>
    table.fields
      .filter(
        (field) =>
          field.type === 'relationship' &&
          'relatedTable' in field &&
          field.relatedTable === parent.tableName &&
          'onDelete' in field &&
          field.onDelete === 'cascade'
      )
      .map((field) => ({
        relation: resolveRunWriteRelation(tables, table.name),
        column: field.name,
      }))
  )
  return links.reduce<Promise<readonly CascadeChild[]>>(async (previous, link) => {
    const found = await previous
    if (link.relation === undefined) return found
    const columns = await storedColumnsOf(runner, dialect, link.relation.physical)
    const key = columns.get(link.column)
    if (!columns.has('deleted_at') || key === undefined) return found
    const rows = await executeRawOn(
      dialect.kind,
      runner,
      sql`SELECT id, CAST(deleted_at AS TEXT) AS deleted_at FROM ${sql.identifier(link.relation.physical)}
          WHERE ${keyEqualsSql(dialect, { name: link.column, type: key.type }, parent.recordId)}`
    )
    const { tableName } = link.relation
    return [
      ...found,
      ...rows.map((row) => ({
        tableName,
        recordId: String(row['id']),
        deletedAt: row['deleted_at'] === null ? null : String(row['deleted_at']),
      })),
    ]
  }, Promise.resolve([]))
}

/** The relations holding a key to `relation`'s ids: each child table and its column. */
const referencingColumns = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  relation: string
): Promise<
  readonly {
    readonly table: SQL
    readonly column: { readonly name: string; readonly type: string }
  }[]
> => {
  if (dialect.kind === 'sqlite') {
    const rows = await executeRawOn(
      dialect.kind,
      runner,
      sql`SELECT m.name AS child, f."from" AS col FROM sqlite_master m, pragma_foreign_key_list(m.name) f
          WHERE m.type = 'table' AND f."table" = ${relation}`
    )
    return rows.map((row) => ({
      table: sql`${sql.identifier(String(row['child']))}`,
      column: { name: String(row['col']), type: '' },
    }))
  }
  const rows = await executeRawOn(
    dialect.kind,
    runner,
    sql`SELECT ns.nspname AS child_schema, cl.relname AS child, att.attname AS col,
               format_type(att.atttypid, NULL) AS col_type
        FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
        WHERE con.contype = 'f'
          AND con.confrelid = to_regclass(quote_ident(current_schema()) || '.' || quote_ident(${relation}))`
  )
  return rows.map((row) => ({
    table: sql`${sql.identifier(String(row['child_schema']))}.${sql.identifier(String(row['child']))}`,
    column: { name: String(row['col']), type: String(row['col_type'] ?? '') },
  }))
}

/**
 * Whether any row of any table holds a key to record `recordId` of `relation`:
 * a relationship field of another record, a link row, any foreign key the
 * database knows. Deleting such a record would cascade to, or be refused by,
 * someone else's row.
 */
export const isRecordReferenced = async (
  runner: Readonly<RawSqlRunner>,
  dialect: Dialect,
  relation: string,
  recordId: string
): Promise<boolean> => {
  const children = await referencingColumns(runner, dialect, relation)
  // One statement at a time: they share the undo's one transaction.
  return children.reduce<Promise<boolean>>(
    async (previous, child) =>
      (await previous) ||
      (
        await executeRawOn(
          dialect.kind,
          runner,
          sql`SELECT 1 AS hit FROM ${child.table} WHERE ${keyEqualsSql(dialect, child.column, recordId)} LIMIT 1`
        )
      ).length > 0,
    Promise.resolve(false)
  )
}
