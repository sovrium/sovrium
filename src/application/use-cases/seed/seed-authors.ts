/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The author values a seed record may write, decided while planning.
 *
 * A row's author columns are the engine's: the records API and every
 * automation take them from the session that writes. A seed is an operator
 * loading her own files from the command line, so it may name the author of a
 * row it inserts, with `@user:<email>` on a `created-by` field. Any other value
 * in an author field (a plain `created-by` value, any `updated-by` or
 * `deleted-by` value) is left out of the row, and the run says so: a value a
 * seed would replace in silence is how a fixture's authorship goes missing.
 */

import { findSeedTable } from './seed-config'
import type { PlannedSeedTable } from './seed-checks'
import type { SeedTableConfig } from './seed-config'
import type { SeedValue } from './seed-values'

/** The field types holding who created, last changed and deleted a row. */
export const AUTHOR_FIELD_TYPES: ReadonlySet<string> = new Set([
  'created-by',
  'updated-by',
  'deleted-by',
])

/** Whether a value in a field of `type` names the row's author: `@user:<email>` on `created-by`. */
const namesAuthor = (type: string, value: SeedValue): boolean =>
  type === 'created-by' && value.kind === 'user'

const skipReason = (type: string): string =>
  type === 'created-by'
    ? `a created-by field takes only '@user:<email>'`
    : `the engine keeps the ${type} field`

/** One table's records without the author values it skips, and a warning per value skipped. */
const withoutSkippedIn = (
  table: PlannedSeedTable,
  config: SeedTableConfig | undefined
): { readonly table: PlannedSeedTable; readonly warnings: readonly string[] } => {
  const authorTypes = new Map(
    (config?.fields ?? [])
      .filter((field) => AUTHOR_FIELD_TYPES.has(field.type))
      .map((field) => [field.name, field.type] as const)
  )
  if (!table.inScope || authorTypes.size === 0) return { table, warnings: [] }
  const skippedOf = (fields: PlannedSeedTable['records'][number]['fields']) =>
    Object.entries(fields).flatMap(([name, value]) => {
      const type = authorTypes.get(name)
      return type === undefined || namesAuthor(type, value) ? [] : [[name, type] as const]
    })
  const outcomes = table.records.map((record) => {
    const skipped = skippedOf(record.fields)
    const names = new Set(skipped.map(([name]) => name))
    return {
      record: {
        ...record,
        fields: Object.fromEntries(
          Object.entries(record.fields).filter(([name]) => !names.has(name))
        ),
      },
      warnings: skipped.map(
        ([name, type]) =>
          `warning: ${table.fileName} (key "${record.key}"): field "${name}" skipped: ` +
          `${skipReason(type)}, so the row is written with the run's own author.`
      ),
    }
  })
  return {
    table: { ...table, records: outcomes.map((outcome) => outcome.record) },
    warnings: outcomes.flatMap((outcome) => outcome.warnings),
  }
}

/**
 * The planned tables without the author values the seed skips, and one
 * warning line per value skipped, naming the file, the record and the field.
 * Only the tables the run writes are judged: a file outside `--table` is read
 * for its keys alone.
 */
export const withoutSkippedAuthorValues = (
  planned: readonly PlannedSeedTable[],
  tables: readonly SeedTableConfig[]
): { readonly tables: readonly PlannedSeedTable[]; readonly warnings: readonly string[] } => {
  const outcomes = planned.map((table) =>
    withoutSkippedIn(table, findSeedTable(tables, table.name))
  )
  return {
    tables: outcomes.map((outcome) => outcome.table),
    warnings: outcomes.flatMap((outcome) => outcome.warnings),
  }
}
