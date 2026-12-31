/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A collection page's `collection.filter`, judged in memory on the one record
 * its address names (`page-collection-resolver.ts`). The list, the sitemap and
 * the prev/next neighbours answer the same filter in SQL; this is its twin for
 * the single row, so both read the record and the literals through the
 * table's field types, and a field holding several values by the values it
 * holds (`held-values.ts`).
 */

import { isEmptyCell } from '@/domain/kernel/matching/empty-value'
import { heldComparisonOf, LIST_MEMBERSHIP_TESTS } from '@/domain/kernel/matching/held-values'
import { asksLinkPresence } from '@/domain/models/app/tables/linked-presence-filter-service'
import { heldFieldOf } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { readStoredValues } from '@/domain/models/app/tables/stored-value-service'
import { readFilterOf } from '@/domain/models/app/tables/user-list-field-service'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** The shape of a declared table the filter reads: its fields' names and types. */
interface CollectionTable {
  readonly name: string
  readonly fields?: readonly {
    readonly name: string
    readonly type: string
    readonly allowMultiple?: unknown
    readonly relatedTable?: unknown
    readonly relationType?: unknown
  }[]
}

/**
 * Numeric comparison helper — returns false unless both operands are numbers.
 * Centralised so the operator dispatch table stays under the cyclomatic-
 * complexity cap.
 */
const numericCompare = (
  cellValue: unknown,
  expected: unknown,
  predicate: (a: number, b: number) => boolean
): boolean =>
  typeof cellValue === 'number' && typeof expected === 'number'
    ? predicate(cellValue, expected)
    : false

/**
 * Per-operator dispatch table for collection-page filter predicates.
 *
 * Supports the literal value branch of `FilterValueSchema`. Any
 * `$currentUser` reference is short-circuited at the call site (see
 * `recordMatchesFilter`) because collection filtering is meant for
 * static publish-state gates (eg. `status eq 'published'`), not
 * session-aware predicates.
 */
const FILTER_OPERATORS: Readonly<
  Record<DataFilter['operator'], (cellValue: unknown, expected: unknown) => boolean>
> = {
  // A list reads as "any of" / "none of" it, as the SQL filter and the records
  // API's `in` / `notIn` read it: a field holding no value matches neither (a
  // missing member of the list names nothing), and the empty text is a value,
  // kept by a `neq` unless it is the compared value. A single `neq` reads as
  // SQL `!=` the same way: a field holding no value is left out.
  eq: (cellValue, expected) =>
    Array.isArray(expected)
      ? cellValue !== null && cellValue !== undefined && expected.includes(cellValue)
      : cellValue === expected,
  neq: (cellValue, expected) =>
    cellValue !== null &&
    cellValue !== undefined &&
    (Array.isArray(expected) ? !expected.includes(cellValue) : cellValue !== expected),
  gt: (cellValue, expected) => numericCompare(cellValue, expected, (a, b) => a > b),
  gte: (cellValue, expected) => numericCompare(cellValue, expected, (a, b) => a >= b),
  lt: (cellValue, expected) => numericCompare(cellValue, expected, (a, b) => a < b),
  lte: (cellValue, expected) => numericCompare(cellValue, expected, (a, b) => a <= b),
  contains: (cellValue, expected) =>
    typeof cellValue === 'string' && typeof expected === 'string'
      ? cellValue.includes(expected)
      : false,
  startsWith: (cellValue, expected) =>
    typeof cellValue === 'string' && typeof expected === 'string'
      ? cellValue.toLowerCase().startsWith(expected.toLowerCase())
      : false,
  between: (cellValue, expected) =>
    Array.isArray(expected) && expected.length === 2
      ? numericCompare(cellValue, expected[0], (a, b) => a >= b) &&
        numericCompare(cellValue, expected[1], (a, b) => a <= b)
      : false,
  in: (cellValue, expected) =>
    Array.isArray(expected) ? (expected as readonly unknown[]).includes(cellValue) : false,
  // Missing, null, `''`, `[]` and `{}` are empty — the one rule,
  // judged on the raw row as the SQL filter judges it (SQLite JSON text too).
  isEmpty: (cellValue) => isEmptyCell(cellValue),
  isNotEmpty: (cellValue) => !isEmptyCell(cellValue),
}

/**
 * Compares a record's field value against a DataFilter predicate.
 */
function recordMatchesFilter(record: Record<string, unknown>, filter: DataFilter): boolean {
  const expected = filter.value
  // `$currentUser` references resolve to objects, not literals; we
  // intentionally short-circuit them as no-match for collection filters.
  if (expected !== null && typeof expected === 'object' && !Array.isArray(expected)) {
    return false
  }
  // A condition on a list column was read as membership (`readFilterOf`).
  const op = FILTER_OPERATORS[filter.operator] ?? LIST_MEMBERSHIP_TESTS[filter.operator]
  return op === undefined ? false : op(record[filter.field], expected)
}

/**
 * Whether a condition of `table` compares the links of a many-to-many field,
 * or asks whether a one-to-many link holds any record. Neither is on the record:
 * only a read of the table answers it.
 */
export const comparesLinks = (
  table: CollectionTable | undefined,
  { field, operator }: DataFilter
): boolean =>
  asksLinkPresence(table?.fields, { field, operator }) ||
  (heldComparisonOf(operator) !== undefined && heldFieldOf(table, field)?.kind === 'links')

/** How a page asks for its record to be judged by the collection's filter. */
export interface CollectionFilterJudgement {
  /** A preview: the filter is not applied. */
  readonly bypassFilter?: boolean
  /**
   * The caller asks the visitor's own list about the conditions on links to many
   * records, which the record does not carry (`collection-listed-filter.ts`).
   */
  readonly linksJudged?: true
}

/**
 * Whether the collection's record satisfies every `collection.filter`
 * predicate, both read through the table's field types — a SQLite checkbox
 * `1` against `eq: true`, a PostgreSQL boolean against `eq: 1` — as the list,
 * sitemap and neighbour reads compare them in SQL. A condition on links to many
 * records keeps no record here, unless `judgement.linksJudged`.
 */
export function recordMatchesCollectionFilter(
  record: Readonly<Record<string, unknown>>,
  collection: { readonly table: string; readonly filter?: readonly DataFilter[] | undefined },
  context: { readonly tables?: readonly CollectionTable[] | undefined } | undefined,
  judgement?: CollectionFilterJudgement
): boolean {
  if (judgement?.bypassFilter === true) return true
  const table = context?.tables?.find((candidate) => candidate.name === collection.table)
  const typed = readStoredValues(table, record)
  return readFilterOf(collection.filter, table?.fields).every((filter) =>
    comparesLinks(table, filter)
      ? judgement?.linksJudged === true
      : recordMatchesFilter(typed, filter)
  )
}
