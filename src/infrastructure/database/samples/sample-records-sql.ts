/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sample records of an app as its tables hold them, and the links that
 * keep some of them: read from the notes, one statement per table and per link.
 */

import { sql, type SQL } from 'drizzle-orm'
import { storedLinksAmong } from '@/domain/models/app/auth/organization-erasure-service'
import { physicalRelationOf } from '../organizations/organization-erasure-records'
import { executeRawOn } from '../sql/dialect-execute'
import { getExistingColumnNames } from '../sql/dialect-introspection'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-junction-tables'
import { inTurn } from '../sql/statement-slices'
import { sampleNotesRef } from './sample-notes-sql'
import type { Dialect, TransactionOn } from '../drizzle/layer'
import type { App } from '@/domain/models/app'
import type { StoredLink } from '@/domain/models/app/auth/organization-erasure-service'
import type { SampleLink, SampleRecord } from '@/domain/models/app/tables/sample-removal-service'

type AppTable = NonNullable<App['tables']>[number]

/** The tables whose records live in this database. */
export const heldTablesOf = (app: App): readonly AppTable[] =>
  (app.tables ?? []).filter(({ source }) => source === undefined)

const cell = (alias: string, column: string): Readonly<SQL> =>
  sql`${sql.identifier(alias)}.${sql.identifier(column)}`

const idText = (alias: string): Readonly<SQL> => sql`CAST(${cell(alias, 'id')} AS TEXT)`

/** The notes of `table` a removal reads: those of one organisation, or all of them. */
export const notesOf = (
  alias: string,
  table: string,
  organizationId: string | undefined
): Readonly<SQL> =>
  sql`${cell(alias, 'kind')} = 'record' AND ${cell(alias, 'table_name')} = ${table}${
    organizationId === undefined
      ? sql``
      : sql` AND ${cell(alias, 'organization_id')} = ${organizationId}`
  }`

/** Epoch milliseconds on PostgreSQL; the value as it is stored on SQLite. */
const instantOf = (dialect: Dialect, value: Readonly<SQL>): Readonly<SQL> =>
  dialect.kind === 'sqlite' ? value : sql`CAST(EXTRACT(EPOCH FROM ${value}) * 1000 AS BIGINT)`

const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i

/** Epoch milliseconds of a stored instant; text naming no zone is UTC, as the engine writes it. */
export const epochMsOf = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined
  const numeric = Number(value)
  if (!Number.isNaN(numeric)) return numeric
  const text = String(value).trim()
  const parsed = Date.parse(HAS_ZONE.test(text) ? text : `${text.replace(' ', 'T')}Z`)
  return Number.isNaN(parsed) ? undefined : parsed
}

/**
 * Whether a record was written after its note. One clock stamps both, and the
 * note is written last, so the run's own write is never later than it.
 */
const isChanged = (updated: unknown, noted: unknown): boolean => {
  const [at, since] = [epochMsOf(updated), epochMsOf(noted)]
  return at !== undefined && since !== undefined && at > since
}

/** Every sample record still in its table, the bin included, the tables in the order of the config. */
export const readSampleRecords = async (
  { tx, dialect }: TransactionOn,
  app: App,
  organizationId: string | undefined
): Promise<readonly SampleRecord[]> => {
  const noted = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT table_name FROM ${sampleNotesRef(dialect)} WHERE kind = 'record'`
  )
  const names = new Set(noted.map((row) => String(row['table_name'])))
  const read = await inTurn(
    heldTablesOf(app).filter(({ name }) => names.has(name)),
    async ({ name }) => {
      const relation = physicalRelationOf(app, name)
      const columns = await getExistingColumnNames(dialect.kind, tx, relation, ['id', 'updated_at'])
      if (!columns.has('id')) return []
      const updated = columns.has('updated_at')
        ? instantOf(dialect, cell('held', 'updated_at'))
        : sql`NULL`
      const rows = await executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT ${idText('held')} AS id, ${updated} AS updated,
                   ${instantOf(dialect, cell('note', 'noted_at'))} AS noted
            FROM ${sql.identifier(relation)} AS held
            JOIN ${sampleNotesRef(dialect)} AS note
              ON ${cell('note', 'record_id')} = ${idText('held')}
             AND ${notesOf('note', name, organizationId)}`
      )
      return rows.map((row) => ({
        table: name,
        id: String(row['id']),
        changed: isChanged(row['updated'], row['noted']),
      }))
    }
  )
  return read.flat()
}

/** Which samples a removal reads, and in which tables there are any. */
interface SamplesRead {
  readonly app: App
  readonly organizationId: string | undefined
  readonly tables: ReadonlySet<string>
}

/** The id of a record that is a sample, else nothing: a person's own is not told apart. */
const sampleIdOf = (value: unknown): string =>
  value === null || value === undefined ? '' : String(value)

/** Each sample a stored link points at, and the sample pointing at it, or a person's record. */
const readStoredLink = async (
  { tx, dialect }: TransactionOn,
  { app, organizationId }: SamplesRead,
  { from, to, columns }: StoredLink
): Promise<readonly SampleLink[]> => {
  const holder = physicalRelationOf(app, from)
  const keyed = (await getExistingColumnNames(dialect.kind, tx, holder, ['id'])).has('id')
  const notes = sampleNotesRef(dialect)
  const matched = sql.join(
    columns.map(({ held, names }) => sql`${cell('target', names)} = ${cell('holder', held)}`),
    sql` AND `
  )
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT ${keyed ? cell('held', 'record_id') : sql`NULL`} AS holder, ${idText('target')} AS target
        FROM ${sql.identifier(holder)} AS holder
        JOIN ${sql.identifier(physicalRelationOf(app, to))} AS target ON ${matched}
        JOIN ${notes} AS note
          ON ${cell('note', 'record_id')} = ${idText('target')} AND ${notesOf('note', to, organizationId)}
        ${
          keyed
            ? sql`LEFT JOIN ${notes} AS held
          ON ${cell('held', 'record_id')} = ${idText('holder')} AND ${notesOf('held', from, organizationId)}`
            : sql``
        }`
  )
  return rows.map((row) => ({
    holder: { table: from, id: sampleIdOf(row['holder']) },
    target: { table: to, id: String(row['target']) },
  }))
}

/** What a field says of the records it links to. */
interface LinkField {
  readonly type: string
  readonly relationType?: string
  readonly relatedTable?: string
}

/** One many-to-many field, as its link table holds it. */
interface Junction {
  readonly relation: string
  readonly from: { readonly table: string; readonly column: string }
  readonly to: { readonly table: string; readonly column: string }
}

const junctionsOf = (tables: readonly AppTable[]): readonly Junction[] =>
  tables.flatMap((source) =>
    source.fields.flatMap((field) => {
      const { type, relationType, relatedTable } = field as LinkField
      if (type !== 'relationship' || relationType !== 'many-to-many') return []
      if (relatedTable === undefined) return []
      const [from, to] = junctionKeyColumns(source.name, relatedTable)
      return [
        {
          relation: generateJunctionTableName(source, { name: field.name, relatedTable }),
          from: { table: source.name, column: from },
          to: { table: relatedTable, column: to },
        },
      ]
    })
  )

/**
 * Each link of a link table with a sample at one end or both, read from either
 * side. A link to a setting of the app keeps nothing: the seed wrote it, and it
 * goes with the sample, whichever organisation the setting serves.
 */
const readJunction = async (
  { tx, dialect }: TransactionOn,
  { organizationId }: SamplesRead,
  { relation, from, to }: Junction
): Promise<readonly SampleLink[]> => {
  const present = await getExistingColumnNames(dialect.kind, tx, relation, [from.column, to.column])
  if (!present.has(from.column) || !present.has(to.column)) return []
  const notes = sampleNotesRef(dialect)
  const endOf = (alias: string, { table, column }: Junction['from']): Readonly<SQL> =>
    sql`LEFT JOIN ${notes} AS ${sql.identifier(alias)}
          ON ${cell(alias, 'record_id')} = CAST(${cell('link', column)} AS TEXT)
         AND ${notesOf(alias, table, organizationId)}`
  const isNoSetting = ({ table, column }: Junction['from']): Readonly<SQL> =>
    sql`NOT EXISTS (SELECT 1 FROM ${notes} AS setting
          WHERE ${cell('setting', 'kind')} = 'setting' AND ${cell('setting', 'table_name')} = ${table}
            AND ${cell('setting', 'record_id')} = CAST(${cell('link', column)} AS TEXT))`
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT ${cell('source', 'record_id')} AS source, ${cell('related', 'record_id')} AS related
        FROM ${sql.identifier(relation)} AS link
        ${endOf('source', from)} ${endOf('related', to)}
        WHERE (${cell('source', 'record_id')} IS NOT NULL OR ${cell('related', 'record_id')} IS NOT NULL)
          AND ${isNoSetting(from)} AND ${isNoSetting(to)}`
  )
  return rows.flatMap((row) => {
    const source = { table: from.table, id: sampleIdOf(row['source']) }
    const related = { table: to.table, id: sampleIdOf(row['related']) }
    return [
      ...(related.id === '' ? [] : [{ holder: source, target: related }]),
      ...(source.id === '' ? [] : [{ holder: related, target: source }]),
    ]
  })
}

/**
 * Every link that points at a sample record, with who holds it. A record of
 * the person's own is held under an empty id: which one it is does not matter,
 * only that the sample stays.
 */
export const readSampleLinks = async (
  on: TransactionOn,
  read: SamplesRead
): Promise<readonly SampleLink[]> => {
  const tables = heldTablesOf(read.app)
  const pointing = storedLinksAmong(tables).filter(({ to }) => read.tables.has(to))
  const joining = junctionsOf(tables).filter(
    ({ from, to }) => read.tables.has(from.table) || read.tables.has(to.table)
  )
  const pointed = await inTurn(pointing, (link) => readStoredLink(on, read, link))
  const joined = await inTurn(joining, (junction) => readJunction(on, read, junction))
  return [...pointed, ...joined].flat()
}
