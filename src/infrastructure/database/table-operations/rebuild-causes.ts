/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a start rebuilds a table, and who asked for it.
 *
 * Some changes no `ALTER` can make, so the table is created anew and its rows
 * copied. Most follow an EDIT of the config. The others are a REPAIR: the engine
 * corrects by itself what an earlier version wrote, on a config nobody touched.
 * The two are not judged alike: an edit that would lose a value is refused, and
 * a repair that would lose one stands aside (`structure-plan.ts`).
 */

import { Effect } from 'effect'
import { shouldUseView } from '../lookup/lookup-view-generators'
import {
  formulaColumnsNeedRebuild,
  formulaColumnsReshaped,
  needsDefinitionReconciliation,
  needsTableRecreation,
  previousTableUnderNewNames,
} from '../schema-migration'
import { columnsAfterRenames } from '../schema-migration/column-detection'
import { detectFieldRenames } from '../schema-migration/rename-detection'
import { staleResolvedDefaults } from '../schema-migration/resolved-default-drift'
import {
  findPreviousTable,
  generatedColumnReadsRetypedColumn,
} from '../schema-migration/table-definition-drift'
import { generateTableConstraints } from '../sql/sql-generators'
import { sqliteConstraintsStale } from './unique-constraint-drift'
import type { SQLExecutionError, TransactionLike } from '../sql/sql-execution'
import type { TableDdlInputs } from './create-table-sql'
import type { LiveColumns } from './rebuild-columns'
import type { LiveTable } from './sqlite-check-drift'
import type { Table } from '@/domain/models/app/tables'

/** Who asked for a rebuild: the edit of the config, or the engine by itself. */
export type RebuildCause = 'edit' | 'repair'

/** One existing table and its edit, as a rebuild is decided from them. */
export interface RebuildCauseParams extends Omit<TableDdlInputs, 'dialect'> {
  readonly tx: Pick<TransactionLike, 'dialect'>
  readonly table: Table
  readonly existingColumns: LiveColumns
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
}

/** Whether the edit reaches the table's definition in the database, or anything it cannot compare. */
export const editReachesTable = (params: RebuildCauseParams): boolean => {
  const { tx, table, previousSchema, tablePrimaryKeyTypes, tableUsesView, hasAuthConfig } = params
  return needsDefinitionReconciliation({
    dialect: tx.dialect,
    table,
    tablePrimaryKeyTypes,
    ...(previousSchema === undefined ? {} : { previousSchema }),
    ...(tableUsesView === undefined ? {} : { tableUsesView }),
    ...(hasAuthConfig === undefined ? {} : { hasAuthConfig }),
  })
}

/** The last definition of the table, its renamed fields under their new names. */
const previousOf = (params: RebuildCauseParams): Table | undefined =>
  previousTableUnderNewNames(params.table, params.previousSchema, params.tablePrimaryKeyTypes) as
    Table | undefined

/** Whether `key` of the field `name` is written otherwise than in the last definition. */
const fieldKeyEdited = (table: Table, previous: Table | undefined, name: string): boolean => {
  const read = (from: Table | undefined): string => {
    const field = from?.fields.find((candidate) => candidate.name === name)
    const { type, default: value } = (field ?? {}) as { type?: unknown; default?: unknown }
    return `${String(type)} ${String(value)}`
  }
  return read(table) !== read(previous)
}

/** The signs an existing table must be rebuilt before anything else is done to it. */
interface EarlySigns {
  /** The `id` type disagrees with the primary key. */
  readonly recreated: boolean
  /** On SQLite, which cannot set a default in place: the date defaults the live columns do not hold. */
  readonly staleDefaults: readonly string[]
  /** A formula column no longer holds what its definition works out. */
  readonly formulas: boolean
}

/** Whether the last definition declares another type of primary key, or is not known. */
const primaryKeyEdited = (table: Table, previous: Table | undefined): boolean =>
  previous === undefined || previous.primaryKey?.type !== table.primaryKey?.type

/** Whether the edit accounts for one of the signs, or the engine corrects it by itself. */
const signsAreEdited = (
  params: RebuildCauseParams,
  { recreated, staleDefaults }: EarlySigns,
  columns: LiveColumns
): boolean => {
  const { tx, table } = params
  const previous = previousOf(params)
  if (recreated && primaryKeyEdited(table, previous)) return true
  if (staleDefaults.some((column) => fieldKeyEdited(table, previous, column))) return true
  return (
    formulaColumnsReshaped(table, previous, tx.dialect) ||
    (generatedColumnReadsRetypedColumn(table, columns, tx.dialect) && editReachesTable(params))
  )
}

/**
 * Why the table is rebuilt instead of altered column by column, before anything
 * else is done to it, or `undefined` when it is not:
 *
 * - the `id` type disagrees with the primary key;
 * - a formula is written differently, changes type, takes the place of a stored
 *   field or gives it up, or reads one whose type changes;
 * - on SQLite, a date default the column does not hold.
 */
export const earlyRebuildCause = (params: RebuildCauseParams): RebuildCause | undefined => {
  const { tx, table, previousSchema } = params
  const { dialect } = tx
  const columns = columnsAfterRenames(
    params.existingColumns,
    detectFieldRenames(table.name, table.fields, previousSchema)
  )
  const stale = dialect === 'sqlite' ? staleResolvedDefaults(table, columns, dialect) : []
  const signs: EarlySigns = {
    recreated: needsTableRecreation(table, columns, dialect),
    staleDefaults: stale.map(({ column }) => column),
    formulas: formulaColumnsNeedRebuild(table, columns, previousOf(params), dialect),
  }
  if (!signs.recreated && signs.staleDefaults.length === 0 && !signs.formulas) return undefined
  return signsAreEdited(params, signs, columns) ? 'edit' : 'repair'
}

/** The constraints of a definition, or `undefined` when a stored one cannot be rendered. */
const constraintsOf = (table: Table): string | undefined => {
  try {
    return generateTableConstraints(table, 'sqlite', undefined, true).join('\n')
  } catch {
    return undefined
  }
}

/** Whether a table this one points at starts or stops being behind a view, or is new under its name. */
const parentMoved = ({ table, previousSchema, tableUsesView }: RebuildCauseParams): boolean =>
  table.fields.some((field) => {
    const parent = 'relatedTable' in field ? String(field.relatedTable) : undefined
    const usesView = parent === undefined ? undefined : tableUsesView?.get(parent)
    if (parent === undefined || usesView === undefined) return false
    const before = findPreviousTable(parent, previousSchema)
    return before === undefined || shouldUseView(before as Table) !== usesView
  })

/**
 * Why a SQLite table is rebuilt for its constraints, which live in the stored
 * `CREATE TABLE` text no `ALTER` rewrites; `undefined` when they hold.
 */
export const constraintsRebuildCause = (
  params: RebuildCauseParams & { readonly tx: TransactionLike },
  live: LiveTable
): Effect.Effect<RebuildCause | undefined, SQLExecutionError> =>
  sqliteConstraintsStale(params.tx, params.table, live).pipe(
    Effect.map((stale) => {
      if (!stale) return undefined
      const previous = previousOf(params)
      const before = previous === undefined ? undefined : constraintsOf(previous)
      const edited =
        before === undefined || before !== constraintsOf(params.table) || parentMoved(params)
      return edited ? 'edit' : 'repair'
    })
  )
