/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of the app's own tables as an import compares them: the columns
 * asked for, the rows in the bin apart, and the links a table keeps in a table
 * of their own put on each row. Nothing is written, and a table or a column
 * the database does not have yet is one with nothing in it.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { seedTablesOf } from '@/application/use-cases/seed/seed-config'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { databaseTableName } from '@/infrastructure/database/table-queries/statement/validation'
import { runTableProgram } from '@/infrastructure/layers/table-layer'
import { linkFieldsOf } from './links'
import type { SeedScope } from './organization'
import type { App } from '@/domain/models/app'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

type Row = Readonly<Record<string, unknown>>

/** The columns a table has; none for one the database does not have. */
export const columnsOf = async (
  { client, dialect }: Pick<TenantDatabase, 'client' | 'dialect'>,
  table: { readonly schema?: string; readonly name: string }
): Promise<ReadonlySet<string>> => {
  const rows = await executeRawOn(
    dialect.kind,
    client,
    dialect.kind === 'postgres'
      ? sql`SELECT column_name AS name FROM information_schema.columns WHERE table_schema = ${table.schema ?? 'public'} AND table_name = ${table.name}`
      : sql`SELECT name FROM pragma_table_info(${table.name})`
  )
  return new Set(rows.map((row) => String(row['name'])))
}

/** The rows of one table, those in its bin apart, with the columns asked for that it has. */
const columnRowsOf = async (
  database: TenantDatabase,
  table: string,
  asked: readonly string[]
): Promise<{ readonly live: readonly Row[]; readonly binned: readonly Row[] }> => {
  const present = await columnsOf(database, { name: databaseTableName(table) })
  if (present.size === 0) return { live: [], binned: [] }
  const columns = ['id', 'deleted_at', ...asked].filter((column) => present.has(column))
  const list = sql.join(
    [...new Set(columns)].map((column) => sql.identifier(column)),
    sql`, `
  )
  const rows = await executeRawOn(
    database.dialect.kind,
    database.client,
    sql`SELECT ${list} FROM ${tenantRelation(database.dialect, table)}`
  )
  const isLive = (row: Row): boolean => (row['deleted_at'] ?? null) === null
  return { live: rows.filter(isLive), binned: rows.filter((row) => !isLive(row)) }
}

/** The links a table keeps apart from its rows, put on each row as the ids it is tied to. */
const withSeveralLinks = async (
  app: App,
  { reach }: SeedScope,
  table: string,
  rows: readonly Row[]
): Promise<readonly Row[]> => {
  const config = seedTablesOf(app).find((one) => one.name === table)
  const several = (config?.fields ?? []).filter(
    (field) => field.type === 'relationship' && field.relationType === 'many-to-many'
  )
  const manyToManyFields = several.map((field) => field.name)
  const fields = linkFieldsOf({ name: table, manyToManyFields }, config)
  if (rows.length === 0 || fields.length === 0) return rows
  const read = await runTableProgram(
    Effect.gen(function* () {
      const repository = yield* TableRepository
      const sourceIds = rows.map((row) => row['id'] as string | number)
      return yield* repository.readManyToMany({ sourceTable: table, sourceIds, fields })
    }),
    app,
    reach
  )
  // Before the app's first run of this config, the links have no table yet: there are none.
  const links = read._tag === 'Failure' ? {} : read.success
  return rows.map((row) => ({
    ...row,
    ...Object.fromEntries(
      fields.map(({ fieldName }) => [fieldName, links[String(row['id'])]?.[fieldName] ?? []])
    ),
  }))
}

/** The rows of some tables, by table, in the app and in its bin. */
export interface TableReads {
  readonly rows: ReadonlyMap<string, readonly Row[]>
  readonly binned: ReadonlyMap<string, readonly Row[]>
}

/** Read the columns asked of each table, of the organisation in reach. */
export const readTables = async (
  app: App,
  scope: SeedScope,
  asked: ReadonlyMap<string, readonly string[]>
): Promise<TableReads> => {
  const read = await Promise.all(
    [...asked].map(async ([table, columns]) => {
      const { live, binned } = await columnRowsOf(scope.database, table, columns)
      // Ids alone were asked for: no link is compared.
      const rows = columns.length < 2 ? live : await withSeveralLinks(app, scope, table, live)
      return { table, rows, binned }
    })
  )
  return {
    rows: new Map(read.map(({ table, rows }) => [table, rows])),
    binned: new Map(read.map(({ table, binned }) => [table, binned])),
  }
}
