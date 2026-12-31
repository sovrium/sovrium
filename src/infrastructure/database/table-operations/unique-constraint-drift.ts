/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Single-field uniqueness on a table that already exists, read from the LIVE
 * catalog rather than from the previous config (see `live-unique-shape.ts`).
 *
 * Three consumers, one reading:
 *
 * - **The SQLite rebuild.** A table-level `UNIQUE` lives in the stored
 *   `CREATE TABLE` text, which no `ALTER TABLE` rewrites. A table still holding
 *   one over a field a live-rows index now holds — a database an earlier version
 *   created — is rebuilt without it, as is a table whose unique primary key is
 *   not enforced.
 * - **The duplicate pre-flight**, on both engines, before any DDL: a field
 *   becoming unique over LIVE rows that share a value is refused with the value
 *   named, instead of failing on the driver's own message, which names none.
 *   Duplicates sitting in the trash do not count: the index ignores them.
 * - **The dry run**, which names each index a field would gain and reports the
 *   same refusal.
 *
 * "Becoming unique" means declared unique and not held in the declared shape by
 * the live catalog, so an applied change plans nothing and probes nothing.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { isUniqueInEachLanguage } from '@/domain/models/app/tables/translatable-unique-service'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { executeSQL, SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import {
  isBtreeUniqueField,
  LIVE_ROWS_PREDICATE,
  liveUniqueIndexName,
} from '../sql/sql-key-constraints'
import { type DeclaredLanguageIndex } from '../sql/sql-language-unique-indexes'
import { liveUniqueIndexNameOf } from '../sql/sql-shared-unique-names'
import { liveUniqueKey, organizationKeyOfField } from '../sql/sql-unique-indexes'
import { languageUniqueRefusals, liveMapColumns } from './language-unique-preflight'
import { readUniqueShapeDrift } from './live-unique-shape'
import { sqliteCheckClausesStale, type LiveTable } from './sqlite-check-drift'
import { sqliteForeignKeyTargetsStale } from './sqlite-foreign-key-target-drift'
import type { Table } from '@/domain/models/app/tables'

type Field = Table['fields'][number]

/** How many duplicated values a refusal names. */
const MAX_LISTED = 3

/** How many characters of one duplicated value a refusal shows. */
const MAX_VALUE_LENGTH = 80

/**
 * The value an ADDED field's default gives every existing row, or `undefined`
 * when the column gets no shared value. `ADD COLUMN … DEFAULT` fills the rows
 * already there on both engines, whether or not the field is required.
 *
 * @public
 */
export const sharedDefaultOf = (field: Field): string | undefined => {
  const value = (field as { readonly default?: unknown }).default
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value !== 'string' || value === '' || value.startsWith('$')) return undefined
  return value
}

const plural = (count: number): string => (count === 1 ? 'row' : 'rows')

/** A duplicated value as a refusal shows it: quoted, and cut to {@link MAX_VALUE_LENGTH}. */
const showValue = (value: string): string =>
  JSON.stringify(value.length > MAX_VALUE_LENGTH ? `${value.slice(0, MAX_VALUE_LENGTH)}…` : value)

/**
 * The refusal for a field becoming unique over rows that share a value. Names
 * at most {@link MAX_LISTED} duplicated values, each cut to
 * {@link MAX_VALUE_LENGTH} characters, and never a value held once. The values
 * are user data, and the refusal reaches the boot log and, when error
 * reporting is on, the error store: the caps bound what either receives.
 *
 * @public
 */
export const formatDuplicateRefusal = (params: {
  readonly tableName: string
  readonly column: string
  readonly rowCount: number
  readonly values: readonly { readonly value: string; readonly rows: number }[]
  readonly valueCount: number
}): string => {
  const { tableName, column, rowCount, values, valueCount } = params
  const listed = values.map((entry) => `    ${showValue(entry.value)}: ${entry.rows} rows`)
  const remainder =
    valueCount > values.length ? [`    … and ${valueCount - values.length} more value(s)`] : []
  return [
    `\`${tableName}.${column}\` cannot take a unique constraint: ${rowCount} ${plural(rowCount)} hold ${valueCount === 1 ? 'the same value' : `${valueCount} duplicated values`}`,
    '',
    ...listed,
    ...remainder,
    '',
    'Remove the duplicates, or leave unique off for this field.',
    'Nothing has been changed.',
  ].join('\n')
}

/**
 * The refusal for a unique field ADDED with a default every existing row would share.
 *
 * @public
 */
export const formatSharedDefaultRefusal = (params: {
  readonly tableName: string
  readonly column: string
  readonly rowCount: number
  readonly value: string
}): string =>
  [
    `\`${params.tableName}.${params.column}\` cannot be added with a unique constraint: its default ${JSON.stringify(params.value)} would be given to all ${params.rowCount} existing rows`,
    '',
    'Add the field without the default, or without unique until each row has its own value.',
    'Nothing has been changed.',
  ].join('\n')

/** Only the records of an organisation, for a rule holding inside each one: any other collides with none. */
const belonging = (closing: readonly string[]): string =>
  closing.map((column) => ` AND ${column} IS NOT NULL`).join('')

/** One `GROUP BY` probe over the non-NULL values of `column` among live rows. */
const probeDuplicates = (
  query: (sql: string) => Effect.Effect<readonly unknown[], SQLExecutionError>,
  tableName: string,
  physicalTableName: string,
  { column, closing }: { readonly column: string; readonly closing: readonly string[] }
): Effect.Effect<readonly string[], SQLExecutionError> => {
  const quoted = quoteSqlIdentifier(column)
  return query(
    `SELECT ${quoted} AS dup_value, COUNT(*) AS dup_rows, SUM(COUNT(*)) OVER () AS dup_total, COUNT(*) OVER () AS dup_values FROM ${quoteSqlIdentifier(physicalTableName)} WHERE ${quoted} IS NOT NULL AND ${LIVE_ROWS_PREDICATE}${belonging(closing)} GROUP BY ${[quoted, ...closing].join(', ')} HAVING COUNT(*) > 1 ORDER BY COUNT(*) DESC LIMIT ${MAX_LISTED}`
  ).pipe(
    Effect.map((raw) => {
      const rows = raw as readonly Record<string, unknown>[]
      const first = rows[0]
      if (first === undefined) return []
      const values = rows.map((row) => ({
        value: String(row['dup_value']),
        rows: Number(row['dup_rows']),
      }))
      return [
        formatDuplicateRefusal({
          tableName,
          column,
          rowCount: Number(first['dup_total']),
          values,
          valueCount: Number(first['dup_values']),
        }),
      ]
    })
  )
}

/** The unique fields being added, each with the default every existing row would take. */
interface SharedDefaults {
  readonly entries: readonly { readonly column: string; readonly value: string }[]
  /** The organisation, when the rules hold inside each one: the most records one of them has. */
  readonly closing: readonly string[]
}

/** The refusal for each added unique field whose default two or more rows would share. */
const probeSharedDefaults = (
  query: (sql: string) => Effect.Effect<readonly unknown[], SQLExecutionError>,
  tableName: string,
  physicalTableName: string,
  { entries: added, closing }: SharedDefaults
): Effect.Effect<readonly string[], SQLExecutionError> => {
  const [organization] = closing
  const counted = `SELECT COUNT(*) AS n FROM ${quoteSqlIdentifier(physicalTableName)} WHERE ${LIVE_ROWS_PREDICATE}`
  const most =
    organization === undefined
      ? counted
      : `${counted}${belonging(closing)} GROUP BY ${organization} ORDER BY COUNT(*) DESC LIMIT 1`
  return added.length === 0
    ? Effect.succeed([])
    : query(most).pipe(
        Effect.map((rows) => {
          const rowCount = Number((rows[0] as { readonly n?: unknown } | undefined)?.n ?? 0)
          return rowCount < 2
            ? []
            : added.map((entry) => formatSharedDefaultRefusal({ tableName, rowCount, ...entry }))
        })
      )
}

/** The added defaults, those of rules over every record apart from those inside each organisation. */
const defaultsByReach = (
  table: Table,
  added: SharedDefaults['entries']
): readonly SharedDefaults[] => {
  const isAcross = (entry: { readonly column: string }) =>
    organizationKeyOfField(table, entry.column).length === 0
  return [
    { entries: added.filter(isAcross), closing: [] },
    { entries: added.filter((entry) => !isAcross(entry)), closing: [ORGANIZATION_COLUMN] },
  ]
}

/** What one existing table would gain in uniqueness, and why it would be refused. */
export interface UniquePlan {
  /** The physical columns becoming unique, in declaration order. */
  readonly columns: readonly string[]
  /** The per-language unique indexes a translatable unique field gains. */
  readonly languageIndexes: readonly DeclaredLanguageIndex[]
  readonly refusals: readonly string[]
}

/**
 * Read the live catalog and probe the rows for every field becoming unique.
 * Read-only: `SELECT`s only, so the dry run reuses it verbatim. A table that
 * declares no unique field issues no query.
 */
export const planUniqueChanges = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  /** The relation that holds the rows today. */
  readonly source: string
  readonly existingColumns: ReadonlyMap<string, unknown>
}): Effect.Effect<UniquePlan, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, source, existingColumns } = params
    if (!table.fields.some((field) => isBtreeUniqueField(field) || isUniqueInEachLanguage(field)))
      return { columns: [], languageIndexes: [], refusals: [] }
    const drift = yield* readUniqueShapeDrift(tx, table, source)
    const missing = new Set([...drift.missing, ...drift.missingKeyed])
    const becoming = table.fields.filter((field) => missing.has(field.name))
    const query = (sql: string) => executeSQL(tx, sql)
    // A column holding maps today is probed per language, or on its collapse.
    const mapColumns = yield* liveMapColumns(tx, source, existingColumns)
    const existing = becoming.filter(
      (field) => existingColumns.has(field.name) && !mapColumns.has(field.name)
    )
    // Until its records belong to an organisation, a rule holding inside each one binds none of them.
    const unowned = !existingColumns.has(ORGANIZATION_COLUMN)
    const binding = (field: { readonly name: string }): boolean =>
      !unowned || organizationKeyOfField(table, field.name).length === 0
    const duplicates = yield* Effect.forEach(existing.filter(binding), (field) =>
      probeDuplicates(query, table.name, source, {
        column: field.name,
        closing: organizationKeyOfField(table, field.name),
      })
    )
    const languages = yield* languageUniqueRefusals({
      tx,
      table,
      relation: source,
      mapColumns,
      missing: drift.missingLanguages.filter((index) => !unowned || index.closing === undefined),
      collapsing: becoming.map((field) => field.name),
    })
    const added = becoming.filter(binding).flatMap((field) => {
      const value = existingColumns.has(field.name) ? undefined : sharedDefaultOf(field)
      return value === undefined ? [] : [{ column: field.name, value }]
    })
    const shared = yield* Effect.forEach(defaultsByReach(table, added), (defaults) =>
      probeSharedDefaults(query, table.name, source, defaults)
    )
    return {
      columns: becoming.map((field) => field.name),
      languageIndexes: drift.missingLanguages,
      refusals: [...duplicates.flat(), ...languages, ...shared.flat()],
    }
  })

/**
 * Refuse, before any DDL, a migration that would make a field unique over rows
 * that share a value. Both engines; schema initialisation is one transaction,
 * so nothing else in the same edit is applied either.
 */
export const guardUniqueDuplicates = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  readonly existingColumns: ReadonlyMap<string, unknown>
}): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx, table, existingColumns } = params
    const source = getPhysicalTableName(table)
    const { refusals } = yield* planUniqueChanges({ tx, table, source, existingColumns })
    if (refusals.length === 0) return
    return yield* new SQLExecutionError({ message: refusals.join('\n\n') })
  })

/**
 * The plan lines for the columns becoming unique: the live-rows index the index
 * sync creates, on both engines.
 *
 * @public
 */
export const uniquePlanLines = (params: {
  readonly physicalTableName: string
  readonly columns: readonly string[]
  /** The table as `applyUniqueDefaults` marks it, for a field whose plain name is shared. */
  readonly table?: Table
}): readonly string[] =>
  params.columns.map(
    (column) =>
      `CREATE UNIQUE INDEX ${params.table === undefined ? liveUniqueIndexName(params.physicalTableName, column) : liveUniqueIndexNameOf(params.table, params.physicalTableName, column)} ON ${params.physicalTableName} (${params.table === undefined ? quoteSqlIdentifier(column) : liveUniqueKey(params.table, column)}) WHERE ${LIVE_ROWS_PREDICATE}`
  )

/**
 * Whether an existing SQLite table must be rebuilt for its definition to hold:
 * its CHECK clauses differ from the declared ones, it still holds a table-level
 * `UNIQUE` a live-rows index replaces, its unique primary key is not enforced,
 * or a foreign key names a relation that no longer holds the referenced rows
 * (`sqliteForeignKeyTargetsStale`). Always `false` on PostgreSQL, which syncs
 * them in place.
 */
export const sqliteConstraintsStale = (
  tx: TransactionLike,
  table: Table,
  live: LiveTable
): Effect.Effect<boolean, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'sqlite') return false
    if (yield* sqliteCheckClausesStale(tx, table, live)) return true
    if (yield* sqliteForeignKeyTargetsStale(tx, live)) return true
    const drift = yield* readUniqueShapeDrift(tx, table, live.relation)
    // A key still to be renamed is unique under the name it has today.
    const renamed = new Set(live.pendingRenames.values())
    return drift.legacy.length > 0 || drift.missingKeyed.some((column) => !renamed.has(column))
  })
