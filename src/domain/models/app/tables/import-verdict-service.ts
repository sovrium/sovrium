/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import does with each row of a file, judged over the whole file.
 *
 *  1. An identical row is already here: a record holds every value the row
 *     gives. Each record answers for one row, so a line written twice in the
 *     file is two records.
 *  2. Otherwise one field recognises the row: it is the same record when
 *     exactly one record holds that value and only one row of the file gives
 *     it. When it could be several, the row is left out.
 *  3. Recognised, and nothing differs: the empty fields are filled.
 *  4. Recognised, and a value differs: nothing of the record changes.
 *  5. Not recognised: the row is added.
 *
 * Pure: the records are read beforehand, and only those the reader may read.
 */

import type { ComparedValues } from './import-comparison-service'
import type { RowRefusal } from './import-refusal-service'

/** A stored record as the import compares it. */
export interface HeldRecord {
  readonly id: string
  readonly values: ComparedValues
  /** The fields holding a value the reader may not read: never equal to what a row gives. */
  readonly unread: ReadonlySet<string>
}

/** The records holding one value of the field that recognises a row. */
export interface Holders {
  /** How many there are; `records` may hold only the first ones. */
  readonly total: number
  readonly records: readonly HeldRecord[]
}

/** A row of the file, as compared, with the value that recognises it. */
export interface JudgedRow {
  readonly values: ComparedValues
  readonly recognisedBy?: string | undefined
}

export type RowVerdict =
  | { readonly kind: 'added' }
  | { readonly kind: 'already-here'; readonly id: string }
  | { readonly kind: 'completed'; readonly id: string; readonly fills: readonly string[] }
  | { readonly kind: 'kept'; readonly id: string; readonly differs: readonly string[] }
  | {
      readonly kind: 'left-out'
      readonly reason: 'several-records' | 'several-rows'
      readonly count: number
    }
  | { readonly kind: 'refused'; readonly why: readonly RowRefusal[] }

/** Whether `record` holds every value the row gives. */
export const holdsEvery = (record: HeldRecord, values: ComparedValues): boolean =>
  Object.entries(values).every(
    ([field, value]) => !record.unread.has(field) && record.values[field] === value
  )

/**
 * The record each row is identical to, each record answering for one row: the
 * first row that could be it takes it.
 */
const identicalTo = (
  rows: readonly JudgedRow[],
  alikeOf: (index: number) => readonly HeldRecord[]
): ReadonlyMap<number, string> => {
  const taken = new Set<string>()
  return new Map(
    rows.flatMap((row, index) => {
      if (Object.keys(row.values).length === 0) return []
      const same = alikeOf(index).find(
        (record) => !taken.has(record.id) && holdsEvery(record, row.values)
      )
      if (same === undefined) return []
      // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- local to this walk: a file of 50,000 rows must not copy the set once per row
      taken.add(same.id)
      return [[index, same.id] as const]
    })
  )
}

/** How many of the rows not yet accounted for give each value. */
const rowsGiving = (
  rows: readonly JudgedRow[],
  settled: ReadonlyMap<number, string>
): ReadonlyMap<string, number> => {
  const open = rows.flatMap((row, index) =>
    row.recognisedBy === undefined || settled.has(index) ? [] : [row.recognisedBy]
  )
  return new Map(
    Object.entries(Object.groupBy(open, (value) => value)).map(([value, given]) => [
      value,
      given?.length ?? 0,
    ])
  )
}

/** A row recognised as `record`: what it fills, or what it says differently. */
const againstRecord = (record: HeldRecord, values: ComparedValues): RowVerdict => {
  const given = Object.entries(values)
  const isEmpty = (field: string): boolean =>
    !record.unread.has(field) && record.values[field] === undefined
  const differs = given
    .filter(
      ([field, value]) =>
        !isEmpty(field) && (record.unread.has(field) || record.values[field] !== value)
    )
    .map(([field]) => field)
  if (differs.length > 0) return { kind: 'kept', id: record.id, differs }
  const fills = given.filter(([field]) => isEmpty(field)).map(([field]) => field)
  return fills.length === 0
    ? { kind: 'already-here', id: record.id }
    : { kind: 'completed', id: record.id, fills }
}

/** What the records holding a row's recognising value make of it. */
const againstHolders = (
  values: ComparedValues,
  found: Holders,
  facts: { readonly answered: ReadonlySet<string>; readonly given: number }
): RowVerdict => {
  // Every record of that value already answers for another row: this one is somebody else.
  const open = found.records.filter((record) => !facts.answered.has(record.id))
  if (open.length === 0 && found.records.length === found.total) return { kind: 'added' }
  if (found.total > 1) return { kind: 'left-out', reason: 'several-records', count: found.total }
  if (facts.given > 1) return { kind: 'left-out', reason: 'several-rows', count: facts.given }
  const [record] = open
  return record === undefined ? { kind: 'added' } : againstRecord(record, values)
}

/** Judge every row of a file at once. */
export const judgeRows = (input: {
  readonly rows: readonly JudgedRow[]
  /** The records a row could be identical to. */
  readonly alikeOf: (index: number) => readonly HeldRecord[]
  /** The records holding each recognising value. */
  readonly holders: ReadonlyMap<string, Holders>
}): readonly RowVerdict[] => {
  const { rows, holders } = input
  const settled = identicalTo(rows, input.alikeOf)
  const answered = new Set(settled.values())
  const giving = rowsGiving(rows, settled)
  return rows.map((row, index): RowVerdict => {
    const same = settled.get(index)
    if (same !== undefined) return { kind: 'already-here', id: same }
    const value = row.recognisedBy ?? ''
    const found = holders.get(value)
    return value === '' || found === undefined
      ? { kind: 'added' }
      : againstHolders(row.values, found, { answered, given: giving.get(value) ?? 1 })
  })
}
