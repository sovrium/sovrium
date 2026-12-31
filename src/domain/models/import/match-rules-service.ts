/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules of the app's own fields the imported records break, which the
 * import takes off so that every record lands: a field always filled in that a
 * record leaves empty, and a value never twice the same that two records share.
 * A rule no record breaks stays, and so does one held between several customer
 * organisations: it protects the others.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { isComputedAppField, type AppField, type AppTable } from './match-app-service'

type Row = Readonly<Record<string, unknown>>

/** One rule taken off a field, and how many records do not follow it. */
export interface LiftedRule {
  readonly table: string
  readonly field: string
  readonly rule: 'required' | 'unique'
  readonly records: number
}

/** The records one table receives, by the id each is kept under. */
export interface ReceivedRecords {
  readonly table: AppTable
  readonly records: readonly {
    readonly id: string
    readonly values: Row
    /** The app has it already: `values` are the ones it changes, and every other stays. */
    readonly held?: boolean
  }[]
}

/** The fields of a table no two records may share a value of. */
export const uniqueFieldsOf = (table: AppTable): readonly AppField[] =>
  table.fields.filter((field) => field.entry['unique'] === true && !isComputedAppField(field))

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === ''

const missing = (field: AppField, { records }: ReceivedRecords): number =>
  field.entry['required'] === true && field.entry['default'] === undefined
    ? records.filter(
        ({ values, held }) =>
          isEmpty(values[field.name]) && (held !== true || Object.hasOwn(values, field.name))
      ).length
    : 0

/** The records sharing a value, among the ones received and the ones the app holds. */
const sharing = (field: AppField, received: ReceivedRecords, held: readonly Row[]): number => {
  if (field.entry['unique'] !== true) return 0
  const records = received.records.filter(
    (record) => record.held !== true || Object.hasOwn(record.values, field.name)
  )
  const ids = new Set(records.map((record) => record.id))
  const brought = records
    .map((record) => record.values[field.name])
    .filter((value) => !isEmpty(value))
    .map(String)
  const there = held
    .filter((row) => !ids.has(String(row[SOURCE_ID_FIELD] ?? '')))
    .map((row) => row[field.name])
    .filter((value) => !isEmpty(value))
    .map(String)
  const arriving = new Set(brought)
  // Two records of the app sharing a value the import does not bring are not its doing.
  const all = [...brought, ...there.filter((value) => arriving.has(value))]
  return [...Map.groupBy(all, (value) => value).values()]
    .filter((group) => group.length > 1)
    .reduce((total, group) => total + group.length, 0)
}

/** The rules to take off the tables that receive records, in the app's order. */
export const liftedRulesOf = (
  received: readonly ReceivedRecords[],
  held: ReadonlyMap<string, readonly Row[]>
): readonly LiftedRule[] =>
  received
    .toSorted((a, b) => a.table.position - b.table.position)
    .flatMap((one) =>
      one.table.fields
        .filter((field) => !isComputedAppField(field))
        .flatMap((field): readonly LiftedRule[] => {
          const at = { table: one.table.name, field: field.name }
          const empty = missing(field, one)
          const shared = sharing(field, one, held.get(one.table.name) ?? [])
          return [
            ...(empty === 0 ? [] : [{ ...at, rule: 'required' as const, records: empty }]),
            ...(shared === 0 ? [] : [{ ...at, rule: 'unique' as const, records: shared }]),
          ]
        })
    )
