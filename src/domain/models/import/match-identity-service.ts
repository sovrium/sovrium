/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What tells the records of a sheet apart when they carry no id: a column
 * whose value is another on every row.
 *
 * The one a decision names comes first, written by an earlier import or by a
 * person. For a list that never landed, the import picks one by itself: the
 * column that fills a field the app never holds the same value of twice. A
 * column with an empty or a repeated value tells nothing, and the rows are
 * then known by their number alone, which a sheet sorted another way changes.
 */

import { relinked } from './match-records-service'
import { decisionFor } from './match-tables-service'
import { writtenText } from './match-values-service'
import type { CanonicalBase, CanonicalField, CanonicalTable } from './canonical-base'
import type { MatchDraft, MatchInput } from './match-draft-service'

/** The value of a column on each row, when it tells them apart. */
const tellingValues = (
  table: CanonicalTable,
  field: CanonicalField | undefined
): readonly string[] | undefined => {
  if (field === undefined || table.records.length === 0) return undefined
  const values = table.records.map((record) => {
    const value = record.values[field.sourceId]
    return value === undefined || value === null ? '' : writtenText(value).trim()
  })
  return values.includes('') || new Set(values).size < values.length ? undefined : values
}

/** The column that fills a field of the app no two records share a value of. */
const uniqueColumn = (draft: MatchDraft, table: CanonicalTable): CanonicalField | undefined =>
  draft.placed
    .filter(({ place }) => place.source === table)
    .flatMap(({ fillings }) => fillings)
    .filter(
      ({ kind, target, sources }) =>
        kind === 'field' && sources.length === 1 && target.entry['unique'] === true
    )
    .flatMap(({ sources }) => sources)
    .find((field) => tellingValues(table, field) !== undefined)

interface Identified {
  readonly table: CanonicalTable
  readonly column: string
  readonly ids: ReadonlyMap<string, string>
}

const identified = (draft: MatchDraft, table: CanonicalTable): readonly Identified[] => {
  const { file, from, identities } = draft.input
  if (identities[table.sourceId] !== 'row-position') return []
  const decision = decisionFor(file.decisions ?? [], from, table)
  const column =
    decision === undefined
      ? uniqueColumn(draft, table)
      : table.fields.find((field) => field.name === decision.identifiedBy)
  const values = tellingValues(table, column)
  if (column === undefined || values === undefined) return []
  const ids = new Map(
    table.records.map((record, index) => [record.sourceId, values[index] ?? ''] as const)
  )
  return [{ table, column: column.name, ids }]
}

const renumbered = (base: CanonicalBase, found: readonly Identified[]): CanonicalBase => {
  const ids = new Map(found.map((one) => [one.table.sourceId, one.ids] as const))
  const idOf = (table: string, record: string): string => ids.get(table)?.get(record) ?? record
  return {
    ...base,
    tables: base.tables.map((table) => ({
      ...table,
      records: table.records.map((record) => ({
        ...record,
        sourceId: idOf(table.sourceId, record.sourceId),
        values: Object.fromEntries(
          Object.entries(record.values).map(
            ([field, value]) => [field, relinked(value, idOf)] as const
          )
        ),
      })),
    })),
  }
}

/** The import with the records of each sheet known by the column that tells them apart, when one does. */
export const withTellingColumns = (draft: MatchDraft): MatchInput => {
  const { input } = draft
  const found = input.base.tables.flatMap((table) => identified(draft, table))
  if (found.length === 0) return input
  return {
    ...input,
    base: renumbered(input.base, found),
    identities: {
      ...input.identities,
      ...Object.fromEntries(found.map(({ table }) => [table.sourceId, 'source-id' as const])),
    },
    identifiedBy: new Map(found.map(({ table, column }) => [table.sourceId, column] as const)),
  }
}

/** The app's field that holds nothing but the column a list's records are told apart by. */
export const identifiedFieldOf = (
  { input, placed }: MatchDraft,
  table: CanonicalTable
): string | undefined => {
  const column = input.identifiedBy?.get(table.sourceId)
  const one = placed.find(({ place }) => place.source === table)
  const field = table.fields.find(({ name }) => name === column)
  if (one === undefined || field === undefined) return undefined
  const filling = one.fillings.find(({ sources }) => sources.includes(field))
  if (filling === undefined) return one.gained.get(field.sourceId)
  return filling.kind === 'field' && filling.sources.length === 1 ? filling.target.name : undefined
}
