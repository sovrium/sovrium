/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { applyAnnouncedWrite, applyWrite, concerns, noteChangeEvent } from './apply-write-refresh'
import {
  asksBy,
  flattenRecord,
  idOf,
  patchRow,
  plannedOf,
  removeEverywhere,
  rowsOf,
  same,
  setRows,
  shapeOf,
  withLabelsOf,
  type Row,
} from './apply-write-rows'
import { derivedReads, isOwnMutation, type DerivedRead } from './page-write-state'
import { getPageQueryClient } from './query-client'
import type { CrudSuccessDetail } from './event-bus'
import type { Query, QueryClient } from '@tanstack/react-query'

/**
 * Someone else's change, applied to the page: the row events the
 * page's app connection carries (`render/scripts/app-connection-script.ts`),
 * already judged by the server for this reader, go through the page's one
 * write entry point as remote writes — no optimism, the change is committed.
 *
 * - An event carrying a mutation id this page sent is its own echo: handed to
 *   the write runtime, which knows what it means, and never applied again.
 * - A row list holding the record takes its new values in place; a removal
 *   (a delete, or a row leaving her view) takes it out, and the total with it.
 * - A new record goes after the last row of a list whose question the browser
 *   can read and that holds the whole result (`plain`, `planned-query.ts`); a
 *   plain list holding one page only counts it; any other list reads itself
 *   again. A list whose question names a field the edit changed does too.
 * - Every figure over the table (a count, a chart, a badge) reads again, all
 *   of them once per {@link COALESCE_MS}, through the write runtime's batched
 *   read; a `resync` (a write of many rows) reads every element of the table.
 * - A record changed is marked for {@link MARK_MS} (`data-remote-change`).
 * - The connection hands the page the events of its first seconds again each
 *   time an island comes alive, so one mounted late still takes them. An event
 *   handed again after its reads were sent reaches only what arrived since:
 *   what was there was read after it ({@link applyAgain}).
 *
 * Reads wait while the tab is hidden, then run once.
 */

/** How long the reads a burst of events asks for are gathered before they are sent. */
export const COALESCE_MS = 250

/** How long a record someone else changed stays marked. */
export const MARK_MS = 1500

/** A row event as the app connection carries it. */
interface RowFrame {
  readonly type?: unknown
  readonly event?: unknown
  readonly table?: unknown
  readonly recordId?: unknown
  readonly record?: unknown
  readonly mutationId?: unknown
}

/** What the next flush reads: per table, the records patched in place (`undefined`: every element). */
const gathered = new Map<string, Set<string> | undefined>()
/** The row lists that could not be patched and read themselves again, by hash. */
const lists = new Map<string, Query>()
const timer: { at?: ReturnType<typeof setTimeout> } = {}

/** What a flush found on the page: the cached queries, and the figures outside the cache. */
interface Found {
  readonly queries: ReadonlySet<string>
  readonly figures: ReadonlySet<DerivedRead>
}
/** The events applied since the last flush, and what the flush that read for each found. */
const awaiting = new Set<object>()
const covered = new WeakMap<object, Found>()

/** The records of a cached answer, all pages; a paged answer's total is its first page's. */
const totalOf = (data: unknown): number | undefined => {
  const held = data as { readonly total?: unknown; readonly pages?: readonly unknown[] } | undefined
  const total = Array.isArray(held?.pages)
    ? (held.pages[0] as { readonly total?: unknown } | undefined)?.total
    : held?.total
  return typeof total === 'number' ? total : undefined
}

/** Rewrite every page's total of a cached answer, moved by `delta`. */
const withTotal = (data: unknown, delta: number): unknown => {
  if (typeof data !== 'object' || data === null) return data
  const held = data as Readonly<Record<string, unknown>>
  if (Array.isArray(held['pages'])) {
    return {
      ...held,
      pages: (held['pages'] as readonly unknown[]).map((page) => withTotal(page, delta)),
    }
  }
  return typeof held['total'] === 'number' ? { ...held, total: held['total'] + delta } : data
}

/** Append `row` to the last page of a cached answer, its total moved by one. */
const appended = (data: unknown, row: Row): unknown => {
  const held = data as Readonly<Record<string, unknown>>
  if (Array.isArray(held['pages'])) {
    const pages = held['pages'] as readonly unknown[]
    const last = pages.length - 1
    return withTotal(
      {
        ...held,
        pages: pages.map((page, index) =>
          index === last
            ? { ...(page as object), records: [...rowsOf(page, 'records'), row] }
            : page
        ),
      },
      1
    )
  }
  return withTotal({ ...held, records: [...rowsOf(held, 'records'), row] }, 1)
}

/** Say that the record `id` of `table` was just changed by someone else, or no longer (`data-table/write-marks.ts`). */
const setRemoteChange = (table: string, id: string, on: boolean): void => {
  document.dispatchEvent(new CustomEvent('sovrium:remote-change', { detail: { table, id, on } }))
}

/**
 * Whether a list-family view's key (`hooks/use-records-query.ts`,
 * `buildPageQueryKey`: prefix, table, view, filter, sort, size, extra
 * parameters) asks nothing only the server can judge: no view, filter, sort,
 * shared filter or search. Naming the fields a view draws (`fields`, with its
 * `envelope`) narrows what each row carries, never which rows answer. Read here
 * rather than declared by the view, so the views' own code stays as small as it was.
 */
const PLAIN_PARAMS: ReadonlySet<string> = new Set(['lang', 'listBody', 'fields', 'envelope'])

const plainListKey = (key: readonly unknown[]): boolean => {
  const [prefix, , view, filter, sort, , extra] = key
  return (
    typeof prefix === 'string' &&
    /-record(s|-pages)$/.test(prefix) &&
    view === undefined &&
    filter === undefined &&
    sort === undefined &&
    Object.keys(extra ?? {}).every((name) => PLAIN_PARAMS.has(name))
  )
}

/** Whether a list's question can be answered in the browser: plain, holding records. */
const isPlain = (query: Query): boolean =>
  shapeOf(query) === 'records' &&
  (plannedOf(query)?.rows?.plain === true || plainListKey(query.queryKey))

/** Whether a cached answer holds every record of its result. */
const holdsWhole = (data: unknown): boolean => {
  const total = totalOf(data)
  return total !== undefined && rowsOf(data, 'records').length >= total
}

/** Mark a list that cannot be patched: it reads itself again at the next flush. */
const rereadList = (query: Query): void => {
  lists.set(query.queryHash, query)
}

/**
 * Place a record one list does not hold: a new one goes after the last row of
 * a plain list holding the whole result, or only counts in a plain list holding
 * one page; an edited one it did not hold (on another page, or just entered
 * her view) goes after the last row of a plain list holding the whole result.
 * Any other list reads itself again.
 */
const place = (client: QueryClient, query: Query, row: Row, created: boolean): void => {
  // A page read ahead and not shown: dropped when a create shifts it, read when shown.
  if (plannedOf(query)?.ahead === true) {
    if (created) client.removeQueries({ queryKey: query.queryKey, exact: true })
    return
  }
  // A read still on its way lands with what the server holds; an answer the
  // page drew (an island not mounted yet) is placed in like a shown one.
  if (query.state.data === undefined) return
  if (!isPlain(query)) return rereadList(query)
  const whole = holdsWhole(query.state.data)
  if (!whole && !created) return
  client.setQueryData(query.queryKey, (data: unknown) =>
    whole ? appended(data, row) : withTotal(data, 1)
  )
}

/** The row lists of `table` in the cache. */
const listsOf = (client: QueryClient, table: string): readonly Query[] =>
  client
    .getQueryCache()
    .findAll()
    .filter((query) => {
      const meta = plannedOf(query)
      return meta?.class === 'rows' && same(meta.rows?.table, table)
    })

/**
 * `values`, labelled for `row`: when the event judged the labels of the keys it
 * names anew (`_display`), each field whose value moved takes the label it
 * sent, or none; a field that did not move keeps the one the row holds.
 */
const relabelled = (row: Row, values: Row): Row =>
  values['_display'] === undefined
    ? values
    : withLabelsOf(
        values,
        Object.keys(values).filter((field) => String(row[field]) !== String(values[field]))
      )

/** Apply someone else's created or edited record to every list of its table (`only` those). */
const applyChange = (
  client: QueryClient,
  table: string,
  frame: RowFrame,
  only: (query: Query) => boolean = () => true
): void => {
  const { id } = addressOf(frame)
  const flat = flattenRecord(frame.record) ?? {}
  const { id: _id, ...values } = flat
  const row: Row = { ...flat, id }
  const fields = Object.keys(values)
  listsOf(client, table)
    .filter(only)
    .forEach((query) => {
      const shape = shapeOf(query)
      const held = rowsOf(query.state.data, shape).some(
        (candidate) => idOf(candidate, shape) === id
      )
      if (!held) return place(client, query, row, frame.event === 'insert')
      if (!isPlain(query) && asksBy(query, fields)) return rereadList(query)
      setRows(client, query, (rows) =>
        rows.map((candidate) =>
          idOf(candidate, shape) === id
            ? patchRow(candidate, relabelled(candidate, values), query)
            : candidate
        )
      )
    })
  setRemoteChange(table, id, true)
  setTimeout(() => setRemoteChange(table, id, false), MARK_MS)
}

/** Read what a burst of events asked for, once. */
function flush(client: QueryClient): void {
  timer.at = undefined
  if (typeof document !== 'undefined' && document.hidden) {
    document.addEventListener('visibilitychange', () => flush(client), { once: true })
    return
  }
  const tables = [...gathered]
  const stale = [...lists.values()]
  gathered.clear()
  lists.clear()
  const found: Found = {
    queries: new Set(
      client
        .getQueryCache()
        .findAll()
        .map((query) => query.queryHash)
    ),
    figures: new Set(derivedReads),
  }
  awaiting.forEach((frame) => covered.set(frame, found))
  awaiting.clear()
  stale.forEach((query) => void client.invalidateQueries({ queryKey: query.queryKey, exact: true }))
  tables.forEach(([table, ids]) => {
    const patched = ids === undefined ? undefined : { table, ids: [...ids] }
    void applyWrite(
      {
        receipt: { tables: [{ table, ...(patched === undefined ? {} : { ids: patched.ids }) }] },
        patched,
      },
      client
    )
  })
}

/** Gather what `table`'s change asks to read; `id` undefined reads every element of it. */
const gather = (client: QueryClient, table: string, id: string | undefined): void => {
  const held = gathered.has(table) ? gathered.get(table) : new Set<string>()
  gathered.set(table, id === undefined || held === undefined ? undefined : held.add(id))
  schedule(client)
}

/** Flush once {@link COALESCE_MS} after the first thing to read. */
const schedule = (client: QueryClient): void => {
  timer.at ??= setTimeout(() => flush(client), COALESCE_MS)
}

/**
 * An event handed again after the flush that read for it (`found`): every
 * element then on the page was read after the change. A list come since takes
 * the change as any list does, an element come since that reads the table
 * reads again, and nothing else is read. A figure outside the cache come since
 * cannot be told apart: the event is then applied as a new one.
 */
function applyAgain(client: QueryClient, table: string, frame: RowFrame, found: Found): void {
  const { id } = addressOf(frame)
  if ([...derivedReads].some((figure) => !found.figures.has(figure))) {
    return applyFrame(client, table, id, frame)
  }
  const arrived = (query: Query): boolean => !found.queries.has(query.queryHash)
  const write = { receipt: { tables: [{ table }] } }
  client
    .getQueryCache()
    .findAll()
    .filter((query) => arrived(query) && concerns(query, write))
    .filter((query) => frame.type === 'resync' || plannedOf(query)?.class !== 'rows')
    .forEach(rereadList)
  if (frame.type === 'delete') removeEverywhere(client, table, [id])
  else if (frame.type === 'change') applyChange(client, table, frame, arrived)
  if (lists.size > 0) schedule(client)
}

/** A change, a removal or a write of many rows, applied as it first arrives. */
function applyFrame(client: QueryClient, table: string, id: string, frame: RowFrame): void {
  if (frame.type === 'resync') return gather(client, table, undefined)
  if (id !== '') applyRecordFrame(client, table, id, frame)
}

/** The table and the record a frame names, the record's id empty when it names none. */
const addressOf = (frame: RowFrame): { readonly table?: string; readonly id: string } => ({
  ...(typeof frame.table === 'string' ? { table: frame.table } : {}),
  id: frame.recordId === undefined ? '' : String(frame.recordId),
})

/** Apply one row event the page's app connection received. */
export function applyRowEvent(detail: unknown, client = getPageQueryClient()): void {
  const frame = (detail ?? {}) as RowFrame
  if (frame.type === 'reconnect') return applyRowReconnect(client)
  const { table, id } = addressOf(frame)
  if (table === undefined) return
  if (isOwnMutation(frame.mutationId)) {
    void noteChangeEvent(String(frame.mutationId), table, client)
    return
  }
  const found = covered.get(frame)
  if (found !== undefined) return applyAgain(client, table, frame, found)
  awaiting.add(frame)
  applyFrame(client, table, id, frame)
}

/** A record's change or removal: applied in every list, then its figures gathered. */
function applyRecordFrame(client: QueryClient, table: string, id: string, frame: RowFrame): void {
  if (frame.type === 'delete') removeEverywhere(client, table, [id])
  else if (frame.type === 'change') applyChange(client, table, frame)
  else return
  gather(client, table, id)
}

/**
 * The connection opened again after a drop: what was sent meanwhile is lost,
 * so every element of the page that reads a table reads once.
 */
function applyRowReconnect(client: QueryClient): void {
  const tables = client
    .getQueryCache()
    .findAll()
    .flatMap((query) => {
      const meta = plannedOf(query)
      return meta === undefined || meta.reads === 'answer' ? [] : meta.reads
    })
  new Set(tables).forEach((table) => gather(client, table, undefined))
}

/**
 * An event a reading island hands the write runtime (`planned-query.ts`):
 * someone else's change (`sovrium:row-event`), or a write announced on the bus.
 */
export const applyBusEvent = (name: string, detail: unknown): unknown =>
  name === 'sovrium:row-event'
    ? applyRowEvent(detail)
    : applyAnnouncedWrite(detail as CrudSuccessDetail)
