/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A condition on a `many-to-many` relationship read through its links AS
 * STORED: what a view's own filter, the filters of a count, rollup or lookup,
 * and a row rule compare. They say which records belong, so they answer the
 * same whoever reads, and a link is compared as any other several-valued field
 * (`held-values.ts`): `equals` and `in` keep a record linked to one of
 * the ids, `notEquals` and `notIn` a record linked to something and to none of
 * them. A record with no link is kept by neither.
 *
 * A filter a reader sends reads links as SHE may read them instead, and keeps a
 * record with no link under `notEquals`: `linked-records-filter-service.ts`.
 */

import {
  comparedValuesOf,
  heldComparisonOf,
  LIST_MEMBER_OPERATOR,
  LIST_NON_MEMBER_OPERATOR,
} from '@/domain/kernel/matching/held-values'
import {
  isLinkedRecordsValue,
  LINKED_RECORDS_OPERATOR,
  type LinkedRecordsValue,
} from './linked-records-filter-service'
import { deriveFieldLinkTableName, type LinkSourceTable } from './table-derived-name-validation'

/** A condition on the links as stored: its operator is always `in` or `notIn`. */
export type StoredLinksValue = Extract<LinkedRecordsValue, { readonly ids: readonly string[] }>

/** The two tables a many-to-many field joins, and its link table. */
export type LinkEnds = Pick<StoredLinksValue, 'sourceTable' | 'relatedTable' | 'linkTable'>

/** The link ends of the many-to-many field `name` of `table`, or `undefined` for any other field. */
export const linkEndsOf = (table: LinkSourceTable, name: string): LinkEnds | undefined => {
  const field = table.fields?.find((candidate) => candidate.name === name)
  if (field?.type !== 'relationship' || field.relationType !== 'many-to-many') return undefined
  const { relatedTable } = field
  if (relatedTable === undefined) return undefined
  return {
    sourceTable: table.name,
    relatedTable,
    linkTable: deriveFieldLinkTableName(table, { name, relatedTable }),
  }
}

/**
 * `operator` over the links of `ends` compared with `value`, or `undefined` for
 * an operator that compares no ids (`isEmpty`, `contains`). A value nothing can
 * be compared with (`null`) keeps no record, whatever the operator.
 */
export const storedLinksValueOf = (
  ends: LinkEnds,
  operator: unknown,
  value: unknown
): StoredLinksValue | undefined => {
  const comparison = heldComparisonOf(operator)
  if (comparison === undefined) return undefined
  const ids = comparedValuesOf(value)
  return ids === undefined
    ? { operator: 'in', ...ends, ids: [], stored: true }
    : { operator: comparison === 'any' ? 'in' : 'notIn', ...ends, ids, stored: true }
}

/**
 * One condition of `table` read through its links as stored, or `undefined` to
 * keep it as written, a condition carrying no `value` included: it restricts
 * nothing, on a link as on any other field.
 */
export const storedLinksConditionOf = (
  leaf: { readonly field?: unknown; readonly operator?: unknown; readonly value?: unknown },
  table: LinkSourceTable
): StoredLinksValue | undefined => {
  const ends = typeof leaf.field === 'string' ? linkEndsOf(table, leaf.field) : undefined
  return ends === undefined || leaf.value === undefined
    ? undefined
    : storedLinksValueOf(ends, leaf.operator, leaf.value)
}

/** The value of a condition rewritten to the links as stored, or `undefined` for any other node. */
const storedLinksIn = (node: {
  readonly operator?: unknown
  readonly value?: unknown
}): StoredLinksValue | undefined => {
  const { operator, value } = node
  if (operator !== LINKED_RECORDS_OPERATOR || !isLinkedRecordsValue(value)) return undefined
  return 'ids' in value && value.stored === true ? value : undefined
}

/**
 * Rewrite every condition comparing a many-to-many field of `table` with ids
 * into one read through its links as stored, through `and` / `or` groups. Every
 * other node is returned as it came.
 */
export function withStoredLinksConditions<T>(filter: T, table: LinkSourceTable): T {
  const hasLinks = (table.fields ?? []).some(
    ({ name }) => name !== undefined && linkEndsOf(table, name) !== undefined
  )
  if (!hasLinks) return filter
  const rewrite = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(rewrite)
    if (typeof node !== 'object' || node === null) return node
    const record = node as Readonly<Record<string, unknown>>
    if (!('operator' in record)) {
      return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, rewrite(child)]))
    }
    const value = storedLinksConditionOf(record, table)
    return value === undefined ? node : { ...record, operator: LINKED_RECORDS_OPERATOR, value }
  }
  return rewrite(filter) as T
}

/**
 * A filter over the links as stored, for a judgement made in memory on a row
 * carrying each many-to-many field as the list of its linked ids: each such
 * condition as a membership test of that list, and the fields it compares,
 * whose ids the row must carry.
 */
export const storedLinksAsLists = <T>(
  filter: T
): { readonly filter: T; readonly linkFields: readonly string[] } => {
  const fieldsOf = (node: unknown): readonly string[] => {
    if (Array.isArray(node)) return node.flatMap(fieldsOf)
    if (typeof node !== 'object' || node === null) return []
    const record = node as Readonly<Record<string, unknown>>
    if (!('operator' in record)) return Object.values(record).flatMap(fieldsOf)
    return storedLinksIn(record) === undefined ? [] : [String(record['field'])]
  }
  const rewrite = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(rewrite)
    if (typeof node !== 'object' || node === null) return node
    const record = node as Readonly<Record<string, unknown>>
    if (!('operator' in record)) {
      return Object.fromEntries(Object.entries(record).map(([key, child]) => [key, rewrite(child)]))
    }
    const links = storedLinksIn(record)
    if (links === undefined) return node
    const operator =
      heldComparisonOf(links.operator) === 'none' ? LIST_NON_MEMBER_OPERATOR : LIST_MEMBER_OPERATOR
    return { ...record, operator, value: links.ids }
  }
  return { filter: rewrite(filter) as T, linkFields: fieldsOf(filter) }
}
