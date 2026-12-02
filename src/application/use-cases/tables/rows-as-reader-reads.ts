/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  rowAsReaderReads,
  type RowGrants,
} from '@/domain/models/app/tables/row-read-admission-service'
import { omitHiddenColumnLookups, omitHiddenLookups } from './hidden-lookup-omission'
import type { LinkReader } from './linked-row-visibility'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/**
 * One stored row as its reader reads it: `stored`, the row with every lookup
 * through a link to a row she may not read left out (what a control's
 * `disabledWhen` and the response blocks are judged on), and `readable`, that
 * row narrowed to the fields she reads (what a `visibleWhen`, a reason's
 * `$record.*` and a sheet action's input are read from).
 */
export interface ReaderRow {
  readonly stored: Row
  readonly readable: Row
}

/** Who reads the rows, and how widely. */
export interface RowReading {
  readonly app: App
  readonly tableName: string
  readonly reader: LinkReader
  /** The rows a scope grant names, each read under the roles it gives as well. */
  readonly grants?: RowGrants | undefined
  readonly includeWriteOnly?: boolean | undefined
  readonly revealProtected?: boolean | undefined
}

/** The {@link RowReading} of a records-API shape: who it reads as, and how widely. */
export const readingOfRecords = (config: {
  readonly app: App
  readonly tableName: string
  readonly session: LinkReader['session']
  readonly userRole: string
  readonly userGroups?: readonly string[] | undefined
  readonly grants?: RowGrants | undefined
  readonly readsWriteOnly?: boolean | undefined
  readonly readsProtected?: boolean | undefined
}): RowReading => ({
  ...{ app: config.app, tableName: config.tableName, grants: config.grants },
  reader: { session: config.session, role: config.userRole, groups: config.userGroups ?? [] },
  ...{ includeWriteOnly: config.readsWriteOnly, revealProtected: config.readsProtected },
})

/**
 * A row whose lookups were already judged for its reader (an automation step's
 * read, which judges every road on the raw rows itself), narrowed to her fields.
 */
export const asReaderRow = (reading: RowReading, stored: Row): ReaderRow => {
  const { app, tableName, reader, grants, includeWriteOnly, revealProtected } = reading
  const caller = { role: reader.role, groups: reader.groups ?? [] }
  return {
    stored,
    readable: rowAsReaderReads({
      ...{ app, tableName, record: stored, caller, grants },
      ...{ includeWriteOnly, revealProtected },
    }),
  }
}

/**
 * Raw rows as the records API serves them to `reading.reader`: the lookups
 * through a key column to a row she may not read dropped first (on the RAW
 * rows, before a field rule can drop the key a lookup is judged by), then the
 * fields narrowed. The single read, the list, the trash and a record control's
 * press all read a row through this, so none can skip a step another takes.
 * `everyRoad` also judges the many-to-many lookups the rows already carry (the
 * trash, which reads no junction afterwards).
 */
export const rowsAsReaderReads = (
  reading: RowReading,
  rows: readonly Row[],
  options: { readonly everyRoad?: boolean } = {}
): Effect.Effect<
  readonly ReaderRow[],
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository
> =>
  (options.everyRoad === true
    ? omitHiddenLookups(reading.app, reading.tableName, rows, reading.reader)
    : omitHiddenColumnLookups(reading.app, reading.tableName, rows, reading.reader)
  ).pipe(
    Effect.map((judged) => judged.map((stored) => asReaderRow(reading, stored))),
    Effect.withSpan('tables.rows-as-reader-reads', {
      attributes: { 'table.name': reading.tableName, rows: rows.length },
    })
  )
