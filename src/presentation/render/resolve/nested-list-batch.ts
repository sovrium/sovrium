/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a list nested in each row of another list, read ONCE for every
 * row the page draws rather than once per row.
 *
 * The outer rows fill each copy of the nested list's binding: `filter: [{
 * field: author, operator: eq, value: $record.id }]` becomes one copy per
 * author, alike but for that one value. {@link planNestedListBatch} groups the
 * copies whose bindings differ in exactly that, and the first copy of a group
 * to read asks the records gate ONCE, with the condition widened to `in` the
 * group's values. Each copy then takes the rows whose field holds its own
 * value, in the order read, cut to its own page: what its own read returns.
 *
 * Why the answer is the same:
 *
 *  - the read is `readRowsForCaller`'s, so the table grant, the row-level rule,
 *    the admission of her list and the column projection apply to it exactly
 *    as they applied to each copy's read;
 *  - each value's window is applied in the read itself (`perValue`): at most
 *    the copy's page per value, ranked in the copy's sort over the rows the
 *    row rule admits, so a row the rule drops never pushes a readable one out
 *    of another copy's page; each row carries how many rows of its value the
 *    reader may read, which is the copy's total;
 *  - it reads no more rows than the copies' own reads would: their pages, per
 *    value, and a read past them (a store that ignores the window) is dropped
 *    for the per-copy reads;
 *  - the read is sorted as each copy's is, and a group keeps the order read.
 *
 * Only an `eq` on a column holding ONE value per row (`id`, a many-to-one or
 * one-to-one relationship, an `integer` field) is widened, and only for copies alike in every
 * other condition, their sort and their page. Any other shape (an `in`, a
 * many-to-many field, two conditions that differ, a binding the page rewrote
 * since) is read per copy, as before. So is a group whose rows do not all
 * carry the column as one value (a binding whose `fields` leave it out), and
 * a group of more values than one statement should bind.
 *
 * A group may hold ONE copy (an outer list drawing one row): it reads as a
 * group of many does, so a page costs the same statements whatever its row
 * count. The labels its rows print (`_display`: a person by name, a linked
 * record by its display field) are read with the group, once, when the copy
 * hands a label reader: each copy's rows arrive labelled (`LABELS_READ`), and
 * neither its row template nor an avatar group reads them again.
 */

import {
  PER_VALUE_RANK_COLUMN,
  PER_VALUE_TOTAL_COLUMN,
} from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { tableBindingOf } from './component-rewrite'
import { LABELS_READ, RECORD_DISPLAY_KEY } from './record-display-labels'
import type { CallerRows, CallerRowsQuery } from './record-read-gate'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

type Row = Readonly<Record<string, unknown>>

/** The labels of rows, read once for all of them, per row in order: the page's label reader. */
export type LabelRows = (
  rows: readonly Row[]
) => Promise<readonly (Readonly<Record<string, unknown>> | undefined)[]>

/**
 * A copy's read served from its group's batched read, or `undefined` for a
 * copy read on its own. `readAll` is the copy's own records gate; `label`, when
 * given, labels the group's rows once.
 */
export type NestedListBatch = (
  tableName: string,
  query: CallerRowsQuery,
  readAll: (query: CallerRowsQuery) => Promise<CallerRows>,
  label?: LabelRows
) => Promise<CallerRows | undefined>

/** The copies of one nested binding: the condition they differ in, and its values. */
interface BatchGroup {
  readonly tableName: string
  readonly index: number
  readonly field: string
  readonly shape: string
  readonly values: readonly (string | number)[]
}

/** The stand-in for the one value the copies of a group differ in. */
const BLANK = '\u0000batched'

/** The most values one `in` binds: far below SQLite's and PostgreSQL's parameter limits. */
const MAX_BATCHED_VALUES = 500

const isScalar = (value: unknown): value is string | number =>
  typeof value === 'number' || typeof value === 'string'

/** A value compared as its column's text: an id read back as a number matches its text. */
const keyOf = (value: unknown): string => String(value)

/** The filter, its `index`-th condition's value blanked, with the sort: what the copies share. */
const shapeOf = (
  tableName: string,
  filter: readonly DataFilter[],
  sort: unknown,
  index: number
): string =>
  JSON.stringify([
    tableName,
    filter.map((condition, i) => (i === index ? { ...condition, value: BLANK } : condition)),
    sort ?? null,
  ])

/** The indices of `filter` an `eq` on one scalar value could be widened on. */
const eqIndicesOf = (filter: readonly DataFilter[]): readonly number[] =>
  filter.flatMap((condition, i) =>
    condition.operator === 'eq' && isScalar(condition.value) ? [i] : []
  )

/** The binding a copy reads: its table, its filter and its sort. */
const readBindingOf = (node: Component) => {
  const binding = tableBindingOf(node)
  const filter = binding?.filter
  if (typeof binding?.table !== 'string' || filter === undefined) return undefined
  return { tableName: binding.table, filter, sort: binding.sort }
}

/** The one condition the copies of a group differ in, or `undefined` when not exactly one. */
function differingIndex(
  bindings: readonly { readonly filter: readonly DataFilter[] }[],
  candidates: readonly number[]
): number | undefined {
  const varying = candidates.filter((i) =>
    bindings.some(
      (binding) => keyOf(binding.filter[i]?.value) !== keyOf(bindings[0]!.filter[i]?.value)
    )
  )
  if (varying.length > 1) return undefined
  return varying[0] ?? candidates[0]
}

/** The groups of copies alike in all but one `eq` value. */
function groupsOf(nodes: readonly Component[]): readonly BatchGroup[] {
  const bindings = nodes.flatMap((node) => {
    const binding = readBindingOf(node)
    return binding === undefined ? [] : [binding]
  })
  // Alike in every condition but the `eq` values: the copies of one nested binding.
  const byTemplate = Map.groupBy(bindings, (binding) => {
    const eqs = new Set(eqIndicesOf(binding.filter))
    return JSON.stringify([
      binding.tableName,
      binding.filter.map((condition, i) =>
        eqs.has(i) ? { ...condition, value: BLANK } : condition
      ),
      binding.sort ?? null,
    ])
  })
  return [...byTemplate.values()].flatMap((copies) => {
    const first = copies[0]!
    const index = differingIndex(copies, eqIndicesOf(first.filter))
    if (index === undefined) return []
    const values = [...new Set(copies.map((copy) => copy.filter[index]!.value as string | number))]
    return [
      {
        tableName: first.tableName,
        index,
        field: first.filter[index]!.field,
        shape: shapeOf(first.tableName, first.filter, first.sort, index),
        values,
      },
    ]
  })
}

/** A value an integer column compares equal to exactly when their texts are equal. */
const isIntegerText = (value: string | number): boolean => /^-?(0|[1-9]\d*)$/.test(String(value))

/**
 * Whether `field` of `tableName` holds one value per row, compared as its text
 * by `eq`: an `id`, a many-to-one or one-to-one relationship, or an `integer`
 * field whose `values` are all written as the column reads them back (`7`,
 * never `07`), so the group splits its rows exactly as each copy's `eq` would.
 */
function holdsOneValue(app: App, group: BatchGroup): boolean {
  const { tableName, field } = group
  if (field === 'id') return true
  const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
  const declared = table?.fields.find((candidate) => candidate.name === field) as
    { readonly type?: string; readonly relationType?: string } | undefined
  if (declared?.type === 'integer') return group.values.every(isIntegerText)
  return (
    declared?.type === 'relationship' &&
    (declared.relationType === 'many-to-one' || declared.relationType === 'one-to-one')
  )
}

/**
 * Each value's rows, in the order read; `undefined` when a row does not carry
 * the column, which the group cannot then be split by.
 */
function rowsByValue(
  rows: readonly Row[],
  field: string
): ReadonlyMap<string, readonly Row[]> | undefined {
  if (rows.some((row) => !isScalar(row[field]))) return undefined
  return Map.groupBy(rows, (row) => keyOf(row[field]))
}

/** One value's rows, and how many rows of that value its reader may read. */
interface ValueRows {
  readonly rows: readonly Row[]
  readonly total: number
}

/** A copy's page, from the rows of its value: cut where its own read would cut it. */
const pageOf = (value: ValueRows | undefined, query: CallerRowsQuery): CallerRows => {
  const rows = value?.rows ?? []
  const start = (query.pageSize ?? 0) * ((query.page ?? 1) - 1)
  const page = query.pageSize === undefined ? rows : rows.slice(start, start + query.pageSize)
  return { rows: page, total: value?.total ?? 0 }
}

/** The group a copy's query belongs to, and its own value, or `undefined` for a copy read alone. */
function copyOf(
  groups: readonly BatchGroup[],
  tableName: string,
  query: CallerRowsQuery
): { readonly group: BatchGroup; readonly value: string | number } | undefined {
  const filter = query.filter ?? []
  const group = groups.find(
    (candidate) =>
      candidate.tableName === tableName &&
      shapeOf(tableName, filter, query.sort, candidate.index) === candidate.shape
  )
  const value = group === undefined ? undefined : filter[group.index]?.value
  if (group === undefined || !isScalar(value)) return undefined
  return group.values.some((candidate) => keyOf(candidate) === keyOf(value))
    ? { group, value }
    : undefined
}

/**
 * The most rows the copies' own reads would read together: each its pages up
 * to its own, for each value; `undefined` when a copy reads every row.
 */
const budgetOf = (group: BatchGroup, query: CallerRowsQuery): number | undefined =>
  query.pageSize === undefined
    ? undefined
    : group.values.length * query.pageSize * (query.page ?? 1)

/**
 * The group's one query, the copies' condition widened to `in`: every row of
 * every value, up to one row past `budget`, so a read that passes it is seen.
 */
function batchedQuery(
  group: BatchGroup,
  query: CallerRowsQuery,
  budget: number | undefined
): CallerRowsQuery {
  const { pageSize: _pageSize, page: _page, ...unpaged } = query
  const filter = (query.filter ?? []).map((condition, i) =>
    i === group.index ? { ...condition, operator: 'in', value: [...group.values] } : condition
  )
  const cap = budget === undefined ? {} : { pageSize: budget + 1 }
  // Each value's window, applied in the read: its pages up to the copy's own.
  const perValue =
    query.pageSize === undefined
      ? {}
      : { perValue: { field: group.field, size: query.pageSize * (query.page ?? 1) } }
  return { ...unpaged, ...cap, ...perValue, filter: filter as readonly DataFilter[] }
}

/**
 * Each value's rows as read, less the window's own columns, with how many rows
 * of the value its reader may read: the window's count when the read carried
 * one, else every row of the value was read.
 */
function valueRowsOf(byValue: ReadonlyMap<string, readonly Row[]>): ReadonlyMap<string, ValueRows> {
  return new Map(
    [...byValue].map(([value, rows]) => {
      const counted = Number(rows[0]?.[PER_VALUE_TOTAL_COLUMN])
      const kept = rows.map(
        ({ [PER_VALUE_TOTAL_COLUMN]: _total, [PER_VALUE_RANK_COLUMN]: _rank, ...row }) => row
      )
      return [value, { rows: kept, total: Number.isFinite(counted) ? counted : rows.length }]
    })
  )
}

/** `rows`, each carrying its labels and marked as labelled; as read without a label reader. */
async function labelledRows(rows: readonly Row[], label: LabelRows | undefined) {
  if (label === undefined || rows.length === 0) return rows
  const labels = await label(rows)
  return rows.map((row, index) => {
    const labelled = labels[index]
    return { ...row, ...(labelled && { [RECORD_DISPLAY_KEY]: labelled }), [LABELS_READ]: true }
  })
}

/** The group's rows by value, or `undefined` when they pass `budget` or cannot be split. */
async function readGroup(
  group: BatchGroup,
  query: CallerRowsQuery,
  readers: { readonly readAll: Parameters<NestedListBatch>[2]; readonly label?: LabelRows }
): Promise<ReadonlyMap<string, ValueRows> | undefined> {
  const budget = budgetOf(group, query)
  const { rows } = await readers.readAll(batchedQuery(group, query, budget))
  // Past the budget, a value's rows may be cut short: each copy reads its own.
  if (budget !== undefined && rows.length > budget) return undefined
  if (rowsByValue(rows, group.field) === undefined) return undefined
  const labelled = rowsByValue(await labelledRows(rows, readers.label), group.field)
  return labelled === undefined ? undefined : valueRowsOf(labelled)
}

/**
 * The batch for the copies of every nested list in `nodes` (the expanded rows
 * of one outer list), or `undefined` when none reads by one `eq` value.
 */
export function planNestedListBatch(
  nodes: readonly Component[],
  app: App
): NestedListBatch | undefined {
  const groups = groupsOf(nodes).filter(
    (group) => group.values.length <= MAX_BATCHED_VALUES && holdsOneValue(app, group)
  )
  if (groups.length === 0) return undefined
  const reads = new Map<string, Promise<ReadonlyMap<string, ValueRows> | undefined>>()
  return async (tableName, query, readAll, label) => {
    const copy = copyOf(groups, tableName, query)
    if (copy === undefined) return undefined
    const { group, value } = copy
    // One read per group and per projection; every copy's own page is cut from it.
    const { fields, liveOnly, pageSize, page } = query
    const readKey = JSON.stringify([group.shape, fields, liveOnly, pageSize, page])
    const cached = reads.get(readKey) ?? readGroup(group, query, { readAll, label })
    // eslint-disable-next-line functional/immutable-data -- the memo IS the batch: one read per group per render, shared by every copy, never escaping this closure
    reads.set(readKey, cached)
    const byValue = await cached
    return byValue === undefined ? undefined : pageOf(byValue.get(keyOf(value)), query)
  }
}
