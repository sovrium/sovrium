/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { TableSource } from './source'

/**
 * What the rest of the engine reads of a table's `source`: whether its rows
 * live in an outside database, the column each field reads, and the app as
 * the engine's own database sees it (the outside tables left out, since the
 * engine never creates, migrates, seeds or indexes them).
 */

/** The field types an outside table holds: the plain ones a SQL column can carry. */
export const OUTSIDE_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'checkbox',
  'date',
  'datetime',
  'single-select',
  'json',
])

/** The writes an outside table may declare. */
export type OutsideWrite = 'create' | 'update' | 'delete'

/** A table with its optional source, in the minimal shape this module reads. */
interface MaybeSourced {
  readonly name: string
  readonly source?: TableSource | undefined
}

/** A table whose rows live in an outside database. */
export type SourcedTable<T extends MaybeSourced = MaybeSourced> = T & {
  readonly source: TableSource
}

/** Whether a table's rows live in an outside database. */
export const isOutsideTable = <T extends MaybeSourced>(table: T): table is SourcedTable<T> =>
  table.source !== undefined

/** The tables of the app whose rows live in an outside database, in config order. */
export const outsideTablesOf = <T extends MaybeSourced>(
  tables: readonly T[] | undefined
): readonly SourcedTable<T>[] => (tables ?? []).filter(isOutsideTable)

/** Whether the app declares any table whose rows live in an outside database. */
export const declaresOutsideTables = (app: {
  readonly tables?: readonly MaybeSourced[] | undefined
}): boolean => (app.tables ?? []).some(isOutsideTable)

/**
 * The app as the engine's own database sees it: its tables less the outside
 * ones. Migrations, seeds, reconcilers, search indexing and every sweep of the
 * engine's own rows read this, so an outside table is never created, altered,
 * written or read there. The same object when the app declares none.
 */
export const withOwnTablesOnly = <A extends { readonly tables?: readonly MaybeSourced[] }>(
  app: A
): A =>
  declaresOutsideTables(app)
    ? { ...app, tables: (app.tables ?? []).filter((table) => !isOutsideTable(table)) }
    : app

/** The outside column a field reads: its mapped column, else the column of its own name. */
export const outsideColumnOf = (source: TableSource, fieldName: string): string =>
  source.columns?.[fieldName] ?? fieldName

/** Whether the source declares a write. */
export const sourceDeclaresWrite = (source: TableSource, write: OutsideWrite): boolean =>
  (source.write ?? []).includes(write)

/** The outside table's schema and table names (`public` is left to the database). */
export const outsideTableParts = (
  source: TableSource
): { readonly schema?: string; readonly table: string } => {
  const [first, second] = source.table.split('.')
  return second === undefined ? { table: first ?? source.table } : { schema: first, table: second }
}
