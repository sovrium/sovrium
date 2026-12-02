/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { entriesOf, type AdviseFinding, type AdvisedApp } from './advise-service'
import {
  DERIVED_INDEX_PREFIX,
  deriveAppIndexes,
  engineIndexColumns,
  isStructuralIndexName,
  leads,
  MAX_DERIVED_INDEXES,
  type DerivedIndex,
} from './tables/derived-index-service'

/**
 * The performance advisors of `sovrium advise`: the reads a table's derived
 * indexes leave over (from the configuration alone), and, with `--database`,
 * an index an earlier version left that the engine's own indexes now cover.
 *
 * Pure: the statistics are read by the caller, read-only, and handed in.
 */

/** One index of a table, as the database lists it. */
export interface MeasuredIndex {
  readonly name: string
  /** Its key columns in order; empty for an expression. */
  readonly columns: readonly string[]
  /**
   * Whether it is unique or carries a `WHERE`: it then holds a rule or serves
   * other rows than an index over the same columns, so it never reads as
   * superseded.
   */
  readonly uniqueOrPartial?: boolean | undefined
}

/** What the database says about one table. */
export interface TableStatistics {
  /** The table's name in the database. */
  readonly table: string
  /** Its record count: the database's own estimate, or a count on SQLite. */
  readonly rows: number
  /** Every index of the table, with its columns. */
  readonly indexes: readonly MeasuredIndex[]
}

/** The configuration the performance advisors read: the tables, and the pages reading them. */
export type PerformanceAdvisedApp = AdvisedApp & { readonly pages?: readonly unknown[] | undefined }

const columnList = (columns: readonly string[]): string => columns.join(', ')

const overflowLine = (index: DerivedIndex): string =>
  `${columnList(index.columns)} (read by ${index.reads.join(', ')})`

/**
 * A table whose reads would need more derived indexes than the engine keeps:
 * one finding naming each index left out and every read it would serve.
 */
export const adviseIndexOverflow = (app: PerformanceAdvisedApp): readonly AdviseFinding[] =>
  [...deriveAppIndexes(app)].flatMap(([table, derived]): readonly AdviseFinding[] =>
    derived.overflow.length === 0
      ? []
      : [
          {
            rule: 'derived-index-overflow',
            category: 'performance',
            severity: 'low',
            path: `tables.${table}`,
            message: `The table "${table}" is read in more ways than the ${MAX_DERIVED_INDEXES} indexes the engine keeps on it, so these reads go without one and scan the table: ${derived.overflow.map(overflowLine).join('; ')}.`,
            fix: 'Let more of these reads share their fields: views and data sources filtering or sorting on the same fields, in the same order, share one index.',
          },
        ]
  )

/** The names a table's `unique` rules give their indexes, lowercase. */
const declaredIndexNames = (table: Readonly<Record<string, unknown>>): ReadonlySet<string> =>
  new Set(
    entriesOf(Array.isArray(table['unique']) ? table['unique'] : []).flatMap((entry) =>
      typeof entry['name'] === 'string' ? [entry['name'].toLowerCase()] : []
    )
  )

/** Whether the engine named `index`. */
const isEngineNamed = (
  index: MeasuredIndex,
  relation: string,
  fields: readonly unknown[]
): boolean => {
  const name = index.name.toLowerCase()
  return (
    name.startsWith(DERIVED_INDEX_PREFIX) ||
    name.startsWith('sqlite_') ||
    name.endsWith('_pkey') ||
    isStructuralIndexName(name, relation, fields)
  )
}

/** The index of the engine that covers `index`, by name, or `undefined`. */
const coveringIndex = (
  index: MeasuredIndex,
  wanted: readonly DerivedIndex[],
  engineMade: readonly MeasuredIndex[]
): string | undefined =>
  wanted.find(
    (derived) =>
      derived.columns.length > index.columns.length && leads(index.columns, derived.columns)
  )?.name ??
  engineMade.find((other) => other.name !== index.name && leads(index.columns, other.columns))?.name

/**
 * An index the engine did not name, and the configuration no longer declares,
 * whose columns lead an index the engine derives or makes anyway: it serves no
 * read the other does not, and slows every write. An index over exactly the
 * columns a derived one wants is not one: the engine adopts it.
 */
export const advisePerformance = (
  app: PerformanceAdvisedApp,
  statistics: readonly TableStatistics[]
): readonly AdviseFinding[] => {
  const derived = deriveAppIndexes(app)
  return entriesOf(app.tables).flatMap((table) => {
    const tableName = String(table['name'])
    const measured = statistics.find((entry) => entry.table === tableName)
    const own = derived.get(tableName)
    if (measured === undefined || own === undefined) return []
    const relation = sanitizeTableName(tableName)
    const declared = declaredIndexNames(table)
    const fields = Array.isArray(table['fields']) ? (table['fields'] as readonly unknown[]) : []
    const structural = engineIndexColumns(own.table)
    const engineMade = measured.indexes.filter(
      (index) =>
        isEngineNamed(index, relation, fields) &&
        structural.some(
          (columns) => columns.length === index.columns.length && leads(index.columns, columns)
        )
    )
    return measured.indexes
      .filter(
        (index) =>
          index.columns.length > 0 &&
          index.uniqueOrPartial !== true &&
          !isEngineNamed(index, relation, fields) &&
          !declared.has(index.name.toLowerCase())
      )
      .flatMap((index): readonly AdviseFinding[] => {
        const covering = coveringIndex(index, own.wanted, engineMade)
        return covering === undefined
          ? []
          : [
              {
                rule: 'superseded-index',
                category: 'performance',
                severity: 'low',
                path: `tables.${tableName}`,
                message: `The index "${index.name}" of table "${tableName}" (${columnList(index.columns)}) leads "${covering}", which the engine keeps from how the app reads the table: it serves no read the other does not, and every write pays for both.`,
                fix: `Drop it: DROP INDEX ${quoteSqlIdentifier(index.name)};`,
              },
            ]
      })
  })
}
