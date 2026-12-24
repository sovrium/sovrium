/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Receipt } from './apply-write-words'
import type { PlannedReads } from './planned-query'
import type { Query, QueryClient } from '@tanstack/react-query'

/**
 * The cached row lists of a page, as the write entry point (`apply-write.ts`)
 * changes them: a record patched or removed in every list holding it, by id,
 * a pending record in the list that opened a create, and what puts each change
 * back, and the records a write took from its writer's reach. The only module
 * besides `apply-write.ts` that writes the page's cache; it also reads a paged
 * list again once removals left it short.
 */

/** A record as a row list holds it. */
export type Row = Readonly<Record<string, unknown>>

type Shape = 'records' | 'candidates' | 'record'

/** What a cached query declared it reads, or nothing for a query that declared nothing. */
export const plannedOf = (query: Query): PlannedReads | undefined => {
  const meta = query.meta as PlannedReads | undefined
  return meta?.class === undefined ? undefined : meta
}

/** Table names as the records API and the receipt write them, in any letter case. */
export const same = (a: string | undefined, b: string): boolean =>
  a?.toLowerCase() === b.toLowerCase()

/** The queries holding the records of `table`, by id. */
export const rowListsOf = (client: QueryClient, table: string): readonly Query[] =>
  client
    .getQueryCache()
    .findAll()
    .filter((query) => {
      const meta = plannedOf(query)
      return meta?.class === 'rows' && same(meta.rows?.table, table)
    })

export const shapeOf = (query: Query): Shape => plannedOf(query)?.rows?.shape ?? 'records'

export const idOf = (row: Row, shape: Shape): string =>
  String((shape === 'candidates' ? row['value'] : row['id']) ?? '')

/** The total a page holds, moved by `delta` rows. */
const movedTotal = (total: unknown, delta: number) =>
  typeof total === 'number' && delta !== 0 ? { total: Math.max(0, total + delta) } : {}

/** One record's answer (`{ record }`): changed in place; a removal leaves it shown, its own reader decides. */
const mapRecord = (
  held: Readonly<Record<string, unknown>>,
  rewrite: (rows: readonly Row[]) => readonly Row[]
): unknown => {
  const record = held['record'] as Row | undefined
  const next = record === undefined ? [] : rewrite([record])
  return next[0] === undefined || next[0] === record ? held : { ...held, record: next[0] }
}

/**
 * Rewrite every list of records a cached answer holds — one page, or the pages
 * of a paged one — keeping the answer itself when nothing changed, and its
 * `total` in step with a row added or removed.
 */
export function mapRows(
  data: unknown,
  shape: Shape,
  rewrite: (rows: readonly Row[]) => readonly Row[]
): unknown {
  if (typeof data !== 'object' || data === null) return data
  const held = data as Readonly<Record<string, unknown>>
  const { pages } = held
  if (Array.isArray(pages)) {
    const next = (pages as readonly unknown[]).map((page) => mapRows(page, shape, rewrite))
    return next.every((page, n) => page === pages[n]) ? data : { ...held, pages: next }
  }
  if (shape === 'record') return mapRecord(held, rewrite)
  const key = shape === 'candidates' ? 'candidates' : 'records'
  const rows = held[key]
  if (!Array.isArray(rows)) return data
  const next = rewrite(rows as readonly Row[])
  if (next === rows) return data
  return { ...held, [key]: next, ...movedTotal(held['total'], next.length - rows.length) }
}

/** The rows a cached answer holds, all pages together. */
export const rowsOf = (data: unknown, shape: Shape): readonly Row[] => {
  const held = (data ?? {}) as Readonly<Record<string, unknown>>
  if (Array.isArray(held['pages'])) {
    return (held['pages'] as readonly unknown[]).flatMap((page) => rowsOf(page, shape))
  }
  if (shape === 'record') return held['record'] === undefined ? [] : [held['record'] as Row]
  const rows = held[shape === 'candidates' ? 'candidates' : 'records']
  return Array.isArray(rows) ? (rows as readonly Row[]) : []
}

/** A record's fields as a row holds them: the records API nests them under `fields`. */
export const flattenRecord = (body: unknown): Row | undefined => {
  if (typeof body !== 'object' || body === null) return undefined
  const { fields, ...rest } = body as Row & { readonly fields?: unknown }
  return typeof fields === 'object' && fields !== null ? { ...rest, ...(fields as Row) } : rest
}

/** A translatable field as a read in every language holds it: its map of languages. */
const isMap = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Where a record carries the labels the server resolved for its keys: a related record's name, an account's. */
const LABELS = '_display'

/**
 * `values`, with the labels of `fields` as the server sent them in `values`:
 * a field it sent no label for has none any more (its key changed, or the
 * reader may not read the one it now names), so a name it held before is
 * never left over a key it no longer stands for.
 */
export const withLabelsOf = (values: Row, fields: readonly string[]): Row => {
  const sent = (isMap(values[LABELS]) ? values[LABELS] : {}) as Row
  const labels = fields.filter((field) => field !== LABELS).map((field) => [field, sent[field]])
  return labels.length === 0 ? values : { ...values, [LABELS]: Object.fromEntries(labels) }
}

/**
 * `values` laid over a row: a picker's choice takes its label field as its
 * label. A row read in every language holds each translatable field as its
 * map, which a value written or answered in one language never replaces: the
 * map stays until that row is read again.
 */
export const patchRow = (row: Row, values: Row, query: Query): Row => {
  if (shapeOf(query) !== 'candidates') {
    const kept = Object.entries(values).filter(
      ([field, value]) => typeof value !== 'string' || !isMap(row[field])
    )
    const patched = { ...row, ...Object.fromEntries(kept) }
    if (!isMap(values[LABELS])) return patched
    // The labels laid are merged field by field: those of the fields left alone stay.
    const { [LABELS]: _laid, ...rest } = patched
    const labels = Object.entries({ ...(row[LABELS] as Row), ...(values[LABELS] as Row) }).filter(
      ([, label]) => label !== undefined
    )
    return labels.length === 0 ? rest : { ...rest, [LABELS]: Object.fromEntries(labels) }
  }
  const label = plannedOf(query)?.rows?.label
  const value = label === undefined ? undefined : values[label]
  return typeof value === 'string' && value !== '' ? { ...row, label: value } : row
}

/** Rewrite the rows of one cached query. */
export const setRows = (
  client: QueryClient,
  query: Query,
  rewrite: (rows: readonly Row[]) => readonly Row[]
): void => {
  client.setQueryData(query.queryKey, (data: unknown) => mapRows(data, shapeOf(query), rewrite))
}

// ---------------------------------------------------------------------------
// Optimistic changes and what puts them back
// ---------------------------------------------------------------------------

/** One unanswered change of fields of one record, and the record as the page held it before. */
export interface OpenPatch {
  readonly values: Row
  readonly held: Row | undefined
}

/** The unanswered changes of each record, oldest first, so they resolve in order. */
const openPatches = new Map<string, readonly OpenPatch[]>()

/** What each open change wrote over: the value a refusal puts back. */
const beforeOf = new WeakMap<OpenPatch, Row>()

const patchKey = (table: string, id: string): string => `${table.toLowerCase()}\u0000${id}`

/** The fields of `keys` as `row` holds them. */
export const pick = (row: Row | undefined, keys: readonly string[]): Row =>
  Object.fromEntries(keys.map((key) => [key, row?.[key]]))

/**
 * The value each of `keys` has in the rows of one record that hold it: a list
 * carrying only the fields it draws lacks the others, so each field is taken
 * from a row that holds it, and a field no row holds is left out.
 */
const heldValues = (rows: readonly Row[], keys: readonly string[]): Row =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const row = rows.find((candidate) => key in candidate)
      return row === undefined ? [] : [[key, row[key]] as const]
    })
  )

/** Lay `values` over the record `id` in every row list holding it. */
const patchEverywhere = (client: QueryClient, table: string, id: string, values: Row): void =>
  rowListsOf(client, table).forEach((query) =>
    setRows(client, query, (rows) =>
      rows.some((row) => idOf(row, shapeOf(query)) === id)
        ? rows.map((row) => (idOf(row, shapeOf(query)) === id ? patchRow(row, values, query) : row))
        : rows
    )
  )

/** Open a change of the record `id`: show `values` everywhere, remembering what they replace. */
export function openPatch(client: QueryClient, table: string, id: string, values: Row): OpenPatch {
  const holders = rowListsOf(client, table)
    .flatMap((query) => rowsOf(query.state.data, shapeOf(query)))
    .filter((row) => idOf(row, 'records') === id)
  const holder = holders[0]
  const patch: OpenPatch = { values, held: holder }
  beforeOf.set(patch, heldValues(holders, Object.keys(values)))
  openPatches.set(patchKey(table, id), [...(openPatches.get(patchKey(table, id)) ?? []), patch])
  patchEverywhere(client, table, id, values)
  return patch
}

/** One change of a record, answered: the values it saved, or none when refused. */
export interface ClosedPatch {
  readonly table: string
  readonly id: string
  readonly patch: OpenPatch
  readonly saved: Row | undefined
}

/**
 * Close one change of a record: on success the values it saved stand; on
 * refusal they are put back. A later change still open on the same fields
 * takes over what this one wrote over, so its own refusal puts back the saved
 * value, never this refused one.
 */
export function closePatch(client: QueryClient, { table, id, patch, saved }: ClosedPatch): void {
  const key = patchKey(table, id)
  const chain = openPatches.get(key) ?? []
  const rest = chain.filter((open) => open !== patch)
  if (rest.length === 0) openPatches.delete(key)
  else openPatches.set(key, rest)
  const settled = saved ?? beforeOf.get(patch)
  const later = chain.slice(chain.indexOf(patch) + 1)
  later.forEach((open) =>
    beforeOf.set(open, { ...beforeOf.get(open), ...pick(settled, Object.keys(open.values)) })
  )
  const covered = new Set(later.flatMap((open) => Object.keys(open.values)))
  // A saved record laid whole: what the server computed (a formula, a lookup, `updatedAt`) shows too.
  // A refusal puts back only what a row held: a field no list carried has no value to restore.
  const free = Object.keys(saved ?? patch.values).filter(
    (field) => !covered.has(field) && (saved !== undefined || field in (settled ?? {}))
  )
  if (free.length > 0) patchEverywhere(client, table, id, pick(settled, free))
}

/**
 * The fields whose value differs between the record as the page held it
 * before a change and the record the server saved: a list whose question
 * names one of them (its filter, its order) may no longer hold the record
 * where it was, or at all.
 */
export const movedFields = (held: Row | undefined, saved: Row): readonly string[] =>
  Object.keys(saved).filter(
    (field) =>
      held === undefined || !(field in held) || String(held[field]) !== String(saved[field])
  )

/** `field` as a whole word of `text`. */
const namesWord = (text: string, field: string): boolean =>
  new RegExp(`(^|\\W)${field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\W|$)`).test(text)

/**
 * Whether the question a cached list asks names one of `fields`. Its key is
 * its question (its filter, its order, its grouping), so a field it names may
 * change what it holds; a list whose question the browser cannot read (a
 * view, a search term) is asked again whatever moved. The fields a list asks
 * each row to carry (`fields`, with its `envelope`) are no part of its
 * question: they narrow a row, never which rows answer.
 */
export const asksBy = (query: Query, fields: readonly string[] | undefined): boolean => {
  if (fields === undefined || fields.length === 0) return false
  if (plannedOf(query)?.rows?.opaque === true) return true
  const question = JSON.stringify(query.queryKey, (name, value: unknown) =>
    name === 'fields' || name === 'envelope' ? undefined : value
  )
  return /"q":"[^"]/.test(question) || fields.some((field) => namesWord(question, field))
}

/** Where a deleted record stood in one list, to put it back there. */
export interface RemovedRow {
  readonly query: Query
  readonly at: number
  readonly row: Row
}

/** Take the records `ids` out of every list holding them, remembering where they stood. */
export const removeEverywhere = (client: QueryClient, table: string, ids: readonly string[]) =>
  rowListsOf(client, table).flatMap((query): RemovedRow[] => {
    const shape = shapeOf(query)
    const removed = rowsOf(query.state.data, shape).flatMap((row, at) =>
      ids.includes(idOf(row, shape)) ? [{ query, at, row }] : []
    )
    if (removed.length > 0) {
      setRows(client, query, (rows) => rows.filter((row) => !ids.includes(idOf(row, shape))))
    }
    return removed
  })

/** Put removed records back where they stood, unless a list already holds them again. */
export const putBack = (client: QueryClient, removed: readonly RemovedRow[]): void =>
  removed.forEach(({ query, at, row }) =>
    setRows(client, query, (rows) =>
      rows.some((held) => idOf(held, shapeOf(query)) === idOf(row, shapeOf(query)))
        ? rows
        : [...rows.slice(0, at), row, ...rows.slice(at)]
    )
  )

/** Written records the writer could read before the write and cannot after it, by table. */
export type Gone = readonly { readonly table: string; readonly ids: readonly string[] }[]

/**
 * The written records the writer could read before the write and cannot after
 * it (the receipt's `gone`) leave every list at once, with no read: her next
 * read would not return them. Removing one already gone changes nothing.
 */
export function removeGone(receipt: Receipt, client: QueryClient): Gone {
  const gone = receipt.tables.flatMap(({ table, gone: ids }) =>
    ids === undefined || ids.length === 0 ? [] : [{ table, ids }]
  )
  gone.forEach(({ table, ids }) => removeEverywhere(client, table, ids))
  return gone
}

/** How long a run of removals must pause before a paged list fills the rows they left. */
const DELETE_QUIET_MS = 1500

const pendingFills = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * A paged list of `tables` that a removal left short (it holds fewer rows than
 * its total) reads again once the removals pause, to fill the page: a person
 * clearing rows one by one does not re-read per delete.
 */
export const fillShortLists = (client: QueryClient, tables: readonly string[]): void => {
  if (tables.length === 0) return
  client
    .getQueryCache()
    .findAll()
    .filter((query) => {
      const meta = plannedOf(query)
      const total = (query.state.data as { readonly total?: unknown } | undefined)?.total
      return (
        meta?.class === 'rows' &&
        tables.some((table) => same(meta.rows?.table, table)) &&
        typeof total === 'number' &&
        total > rowsOf(query.state.data, shapeOf(query)).length
      )
    })
    .forEach((query) => {
      clearTimeout(pendingFills.get(query.queryHash))
      pendingFills.set(
        query.queryHash,
        setTimeout(() => {
          pendingFills.delete(query.queryHash)
          void client.invalidateQueries({ queryKey: query.queryKey, exact: true })
        }, DELETE_QUIET_MS)
      )
    })
}
