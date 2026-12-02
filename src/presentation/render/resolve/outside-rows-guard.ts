/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page renderer's two halves for a table whose rows live in an outside
 * database.
 *
 *   - Its database readers never reach the app's own database for such a table:
 *     no rows, no count, no record. A road the renderer has not routed to the
 *     outside reader therefore draws nothing, and never answers a driver error.
 *   - The lists, records and record views a page draws of it are read through
 *     `readOutsideRows`, the route layer's reader built on the records API's own
 *     permission compiler, so a page shows exactly what that API answers her.
 */

import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import type { DataSourceDb } from './data-source-contracts'
import type { ReadOutsideRows } from '@/application/ports/services/outside-rows-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'

/**
 * A page's database readers with the route layer's reader of outside rows,
 * folded in beside the caller's other readers. Absent, an outside table draws
 * no row on the server, and it is never read from the app's own database.
 */
export type OutsideReadingDb = DataSourceDb & { readonly readOutsideRows?: ReadOutsideRows }

/** Whether `tableName` names a table of `app` whose rows live in an outside database. */
export const isOutsideTableOf = (app: App, tableName: string): boolean =>
  (app.tables ?? []).some((table) => table.name === tableName && isOutsideTable(table))

/** Whether a read names a table whose rows live in an outside database. */
export const readsOutside = (read: { readonly app: App; readonly tableName: string }): boolean =>
  isOutsideTableOf(read.app, read.tableName)

/** `db` whose own-database readers answer nothing for an outside table. */
export const withOutsideTablesKeptOut = (db: DataSourceDb, app: App): DataSourceDb => {
  if (!(app.tables ?? []).some(isOutsideTable)) return db
  const outside = (tableName: string) => isOutsideTableOf(app, tableName)
  return {
    ...db,
    fetchRecords: async (tableName, options) =>
      outside(tableName) ? [] : db.fetchRecords(tableName, options),
    countRecords: async (tableName, filter, options) =>
      outside(tableName) ? 0 : db.countRecords(tableName, filter, options),
    fetchSingleRecord: async (tableName, paramField, paramValue, options) =>
      outside(tableName)
        ? undefined
        : db.fetchSingleRecord(tableName, paramField, paramValue, options),
  }
}

/** A page's read of an outside table's rows. */
export interface OutsideRowsRead {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly query: {
    readonly fields?: readonly string[]
    readonly filter?: readonly DataFilter[]
    readonly sort?: readonly DataSort[]
    readonly pageSize?: number
    readonly page?: number
    readonly recordId?: string
  }
}

/** Each row narrowed to `fields` (and its `id`), when the read names any. */
const narrowed = (
  rows: readonly Record<string, unknown>[],
  fields: readonly string[] | undefined
): readonly Record<string, unknown>[] =>
  fields === undefined
    ? rows
    : rows.map((row) =>
        Object.fromEntries(
          Object.entries(row).filter(([name]) => name === 'id' || fields.includes(name))
        )
      )

/**
 * The rows of an outside table the page's reader may read, and how many in
 * all, through the route layer's reader: no row when it is absent.
 */
export async function readOutsideRowsFor(
  input: OutsideRowsRead
): Promise<{ readonly rows: readonly Record<string, unknown>[]; readonly total: number }> {
  const read = (input.db as OutsideReadingDb).readOutsideRows
  if (read === undefined) return { rows: [], total: 0 }
  const { fields, ...query } = input.query
  const answer = await read(input.app, input.tableName, input.session, query)
  return { rows: narrowed(answer.rows, fields), total: answer.total }
}

/**
 * The one row of an outside table a single-record page shows, as the page's
 * reader may read it: `at.value`, the URL segment the page's `param` names, is
 * the record's key whatever that segment is called, as on a stored table.
 */
export async function readOutsideRecordFor(
  input: Omit<OutsideRowsRead, 'query'> & {
    readonly at: { readonly field: string; readonly value: string }
    readonly fields?: readonly string[] | undefined
  }
): Promise<Record<string, unknown> | undefined> {
  const query = {
    recordId: input.at.value,
    ...(input.fields === undefined ? {} : { fields: input.fields }),
  }
  const { rows } = await readOutsideRowsFor({ ...input, query })
  return rows[0]
}
