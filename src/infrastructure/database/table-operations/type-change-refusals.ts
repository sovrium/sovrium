/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusals of a field-type change over the live rows, for the start and
 * for its dry run: the scan of `type-change-preflight.ts`, read so that a field
 * renamed in the same edit is still compared with its own column.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { previousTableUnderNewNames } from '../schema-migration/column-change-plan'
import { columnsAfterRenames, type ExistingColumnInfo } from '../schema-migration/column-detection'
import { detectFieldRenames } from '../schema-migration/rename-detection'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { legacyDuration } from './sqlite-date-normalisation'
import {
  detectUnconvertibleRows,
  planTypeChangeProbes,
  resolveProbeIdColumn,
  type TypeChangeProbe,
} from './type-change-preflight'
import type { Table } from '@/domain/models/app/tables'

/** What a field-type change is judged against: the table, its live columns, the previous schema. */
export interface TypeChangeParams {
  readonly tx: TransactionLike
  readonly table: Table
  /** The relation that holds the rows today. */
  readonly source: string
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
  /** The fields whose values the migration itself rewrites, which nothing here judges again. */
  readonly settled?: ReadonlySet<string> | undefined
}

/** What finds the columns to scan: a renamed field is compared with its own last definition. */
type ProbeInputs = Omit<TypeChangeParams, 'tx' | 'source'> & {
  readonly fieldRenames?: ReadonlyMap<string, string>
  /** The columns the edit removes: none is converted. */
  readonly removed?: ReadonlySet<string>
  /** Every table the config declares, by name: finds a renamed table's last definition. */
  readonly declared?: ReadonlyMap<string, unknown>
}

/** The columns whose type changes, each under the name it has today. */
const typeChangeProbesOf = (inputs: ProbeInputs): readonly TypeChangeProbe[] => {
  const { table, existingColumns, previousSchema, removed, settled } = inputs
  const previous = previousTableUnderNewNames(table, previousSchema, inputs.declared)
  if (previous === undefined) return []
  const renames =
    inputs.fieldRenames ?? detectFieldRenames(table.name, table.fields, previousSchema)
  const kept = new Map([...existingColumns].filter(([name]) => removed?.has(name) !== true))
  const formerNames = new Map([...renames].map(([from, to]) => [to, from]))
  return planTypeChangeProbes({
    table,
    existingColumns: columnsAfterRenames(kept, renames),
    previousSchema: { tables: [previous] },
  })
    .filter((probe) => settled?.has(probe.columnName) !== true)
    .map((probe) => ({
      ...probe,
      columnName: formerNames.get(probe.columnName) ?? probe.columnName,
    }))
}

/**
 * Whether the edit makes a number, a duration or a yes/no of a text column that
 * no ALTER converts: any on SQLite, one renamed in the same edit on PostgreSQL.
 * Beside another edit it would keep its text type, and give its numbers back as text.
 */
export const retypesPastAlters = (params: Omit<TypeChangeParams, 'source'>): boolean => {
  const { tx, table, previousSchema } = params
  const renames = detectFieldRenames(table.name, table.fields, previousSchema)
  return typeChangeProbesOf(params).some(
    ({ columnName }) => tx.dialect === 'sqlite' || renames.has(columnName)
  )
}

/**
 * The refusals of a field-type change over the live rows; none when no type
 * changes. Read-only, before any rename runs.
 */
export const typeChangeRefusals = (
  params: TypeChangeParams
): Effect.Effect<readonly string[], SQLExecutionError> =>
  scanProbes(params, typeChangeProbesOf(params))

/**
 * {@link typeChangeRefusals} for a rebuild, which gives every column its
 * declared type at once, a renamed one included. Read-only, before any rename
 * runs: each scan and each refusal names the column as it is today. A column
 * the edit removes is not converted, so it is not judged.
 */
export const rebuildTypeChangeRefusals = (
  params: TypeChangeParams & {
    readonly fieldRenames: ReadonlyMap<string, string>
    readonly removed: ReadonlySet<string>
    readonly tablePrimaryKeyTypes: ReadonlyMap<string, unknown>
  }
): Effect.Effect<readonly string[], SQLExecutionError> =>
  scanProbes(params, typeChangeProbesOf({ ...params, declared: params.tablePrimaryKeyTypes }))

/**
 * What a probe's query leaves out: on SQLite, a text that becomes a duration
 * and is written as clock text (`1:30`), which the same migration turns into
 * its number of seconds (`generateSqliteDateNormalisation`).
 */
const convertedAnyway = (
  { tx }: TypeChangeParams,
  { columnName, targetFieldType }: TypeChangeProbe
): string =>
  tx.dialect === 'sqlite' && targetFieldType === 'duration'
    ? ` AND NOT ${legacyDuration(quoteSqlIdentifier(columnName))}`
    : ''

/** Scan the rows each probe names; no query when there is none. */
const scanProbes = (
  params: TypeChangeParams,
  probes: readonly TypeChangeProbe[]
): Effect.Effect<readonly string[], SQLExecutionError> =>
  Effect.forEach(probes, (probe) =>
    detectUnconvertibleRows({
      query: (sql) => executeSQL(params.tx, `${sql}${convertedAnyway(params, probe)}`),
      tableName: params.table.name,
      physicalTableName: params.source,
      idColumn: resolveProbeIdColumn(params.existingColumns),
      probes: [probe],
    })
  ).pipe(Effect.map((refusals) => refusals.flat()))
