/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readPageAgain, waitsShown } from './apply-write-reconnect'
import { applyAnnouncedWrite, applyWrite, concerns, noteChangeEvent } from './apply-write-refresh'
import {
  asksBy,
  flattenRecord,
  idOf,
  patchRow,
  plannedOf,
  removeEverywhere,
  rowListsOf,
  rowsOf,
  setRows,
  shapeOf,
  withLabelsOf,
  type Row,
} from './apply-write-rows'
import { drawnInAnotherOrganization } from './drawn-in-another-organization'
import {
  groupedBy as groupedByKey,
  plainListKey,
  recounted,
  totalOf,
  withTotal,
} from './list-question'
import { derivedReads, isOwnMutation } from './page-write-state'
import { getPageQueryClient } from './query-client'
import type { CrudSuccessDetail } from './event-bus'
import type { DerivedRead } from './page-write-state'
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
 *   plain list holding one page only counts it, as a list the server only
 *   counts by group also counts it in its group; any other list reads itself
 *   again, and so does one whose question names a field the edit moved.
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
const MARK_MS = 1500

/** A row event as the app connection carries it. */
interface RowFrame {
  readonly type?: unknown
  readonly event?: unknown
  readonly table?: unknown
  readonly recordId?: unknown
  readonly record?: unknown
  readonly mutationId?: unknown
}

/** The record a frame names, empty when it names none. */
const idIn = ({ recordId }: RowFrame): string => (recordId === undefined ? '' : String(recordId))

/** What the next flush reads: per table, the records patched in place (`undefined`: every element). */
const gathered = new Map<string, Set<string> | undefined>()
/** The row lists that could not be patched and read themselves again, by hash. */
const lists = new Map<string, Query>()
/** The comment threads someone else changed, by table and record: their figures read once per burst. */
const threads = new Map<string, { readonly table: string; readonly recordId: string }>()
const timer: { at?: ReturnType<typeof setTimeout> } = {}

/** What a flush found on the page: the cached queries, and the figures outside the cache. */
interface Found {
  readonly queries: ReadonlySet<string>
  readonly figures: ReadonlySet<DerivedRead>
}
/** The events applied since the last flush, and what the flush that read for each found. */
const awaiting = new Set<object>()
const covered = new WeakMap<object, Found>()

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

/** Whether a list's question can be answered in the browser: plain, holding records. */
const isPlain = (query: Query): boolean =>
  shapeOf(query) === 'records' &&
  (plannedOf(query)?.rows?.plain === true || plainListKey(query.queryKey))

/** The fields a list of records also has the server count by (`list-question.ts`). */
const groupedBy = (query: Query): readonly string[] | undefined =>
  shapeOf(query) === 'records' ? groupedByKey(query.queryKey) : undefined

/**
 * The answer a list not holding `row` takes it into: a plain list's as it is, a grouped list's
 * with a new record counted in its groups; nothing when the list reads itself again.
 */
const placeable = (query: Query, row: Row, created: boolean): unknown => {
  const by = groupedBy(query)
  return by
    ? created && recounted(query.state.data, row, by, 1)
    : isPlain(query) && query.state.data
}

/** Whether a cached answer holds every record of its result. */
const holdsWhole = (data: unknown): boolean => {
  const total = totalOf(data)
  return total !== undefined && rowsOf(data, 'records').length >= total
}

/** Mark a list that cannot be patched: it reads itself again at the next flush. */
const rereadList = (query: Query): void => {
  lists.set(query.queryHash, query)
}

/** The lists each event already moved a count of: handed again, it moves none twice. */
const reached = new WeakMap<object, WeakSet<Query>>()
/** Whether `frame` reaches `query` for the first time, noting that it now has. */
const firstReach = (frame: object, query: Query): boolean => {
  const met = reached.get(frame) ?? new WeakSet<Query>()
  reached.set(frame, met)
  return !met.has(query) && Boolean(met.add(query))
}

/**
 * Place a record one list does not hold: a new one goes after the last row of
 * a list holding the whole result ({@link placeable}), or only counts in one
 * holding one page; an edited one it did not hold (on another page, or just
 * entered her view) goes after the last row of a list holding the whole result.
 * Any other list reads itself again. A record counted and not held stays
 * unheld, so the same event handed again counts in no list twice.
 */
const place = (client: QueryClient, query: Query, row: Row, frame: RowFrame): void => {
  const created = frame.event === 'insert'
  // A page read ahead and not shown: dropped when a create shifts it, read when shown.
  if (plannedOf(query)?.ahead === true) {
    if (created) client.removeQueries({ queryKey: query.queryKey, exact: true })
    return
  }
  // A read still on its way lands with what the server holds; an answer the
  // page drew (an island not mounted yet) is placed in like a shown one.
  if (query.state.data === undefined) return
  const data = placeable(query, row, created)
  if (!data) return rereadList(query)
  const whole = holdsWhole(data)
  if ((!whole && !created) || !firstReach(frame, query)) return
  client.setQueryData(query.queryKey, whole ? appended(data, row) : withTotal(data, 1))
}

/**
 * Take someone else's removed record out of every list of `table`, and out of
 * its groups' counts. A grouped list holding one page and not the record
 * cannot tell which group held it: it reads itself again. An element showing
 * that one record (a sheet open on it) reads it again, and is told it is gone.
 */
const removeRemote = (client: QueryClient, table: string, frame: RowFrame): void => {
  const removed = removeEverywhere(client, table, [idIn(frame)])
  removed
    .filter(({ query }) => shapeOf(query) === 'record')
    .forEach(({ query }) => rereadList(query))
  rowListsOf(client, table).forEach((query) => {
    const by = groupedBy(query)
    if (by === undefined || !firstReach(frame, query)) return
    const held = removed.find((at) => at.query === query)
    const data = held && recounted(query.state.data, held.row, by, -1)
    if (data) client.setQueryData(query.queryKey, data)
    else if (held || !holdsWhole(query.state.data)) rereadList(query)
  })
}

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
  const id = idIn(frame)
  const flat = flattenRecord(frame.record) ?? {}
  const { id: _id, ...values } = flat
  const row: Row = { ...flat, id }
  rowListsOf(client, table)
    .filter(only)
    .forEach((query) => {
      const shape = shapeOf(query)
      const held = rowsOf(query.state.data, shape).find(
        (candidate) => idOf(candidate, shape) === id
      )
      if (!held) return place(client, query, row, frame)
      // Only a field whose value moved can change what the list's question answers: the
      // same event handed again, or a record it already placed, moves none.
      const moved = Object.keys(values).filter(
        (field) => JSON.stringify(held[field]) !== JSON.stringify(values[field])
      )
      if (!isPlain(query) && asksBy(query, moved)) return rereadList(query)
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

/** Apply a record's removal or change to every list of its table (`only` those); whether `frame` was one. */
const applyToLists = (
  client: QueryClient,
  table: string,
  frame: RowFrame,
  only?: (query: Query) => boolean
): boolean => {
  if (frame.type === 'delete') removeRemote(client, table, frame)
  else if (frame.type === 'change') applyChange(client, table, frame, only)
  else return false
  return true
}

/** Read what a burst of events asked for, once. */
function flush(client: QueryClient): void {
  timer.at = undefined
  if (waitsShown(() => flush(client))) return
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
  const written = [...threads.values()]
  threads.clear()
  written.forEach((thread) => void applyWrite({ receipt: { tables: [] }, thread }, client))
  tables.forEach(([table, ids]) => {
    const patched = ids && { table, ids: [...ids] }
    void applyWrite({ receipt: { tables: [patched ?? { table }] }, patched }, client)
  })
  // After the figures, a list read once: one the refresh already reads again is not asked twice.
  stale.forEach(
    (query) =>
      void client.invalidateQueries(
        { queryKey: query.queryKey, exact: true },
        { cancelRefetch: false }
      )
  )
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
  if ([...derivedReads].some((figure) => !found.figures.has(figure))) {
    return applyFrame(client, table, frame)
  }
  const arrived = (query: Query): boolean => !found.queries.has(query.queryHash)
  const write = { receipt: { tables: [{ table }] } }
  client
    .getQueryCache()
    .findAll()
    .filter((query) => arrived(query) && concerns(query, write))
    .filter((query) => frame.type === 'resync' || plannedOf(query)?.class !== 'rows')
    .forEach(rereadList)
  applyToLists(client, table, frame, arrived)
  if (lists.size > 0) schedule(client)
}

/** A change, a removal or a write of many rows, applied as it first arrives. */
function applyFrame(client: QueryClient, table: string, frame: RowFrame): void {
  const id = idIn(frame)
  if (frame.type === 'resync') gather(client, table, undefined)
  else if (id && applyToLists(client, table, frame)) gather(client, table, id)
}

/** The connection opened again after a drop: every element reading a table reads once (`apply-write-reconnect.ts`). */
const applyRowReconnect = (client: QueryClient): void =>
  readPageAgain(
    () =>
      client
        .getQueryCache()
        .findAll()
        .flatMap((query) => {
          const meta = plannedOf(query)
          return meta === undefined || meta.reads === 'answer' ? [] : meta.reads
        }),
    (tables) => applyWrite({ receipt: { tables: tables.map((table) => ({ table })) } }, client)
  )

/**
 * Apply one row event the page's app connection received; none on a page drawn
 * in another organisation than its reader works in now: the page keeps what it
 * shows. The server ends a connection opened where she no longer works; the one
 * opened after it, once she is back, has the page read what it missed.
 */
export function applyRowEvent(detail: unknown, client = getPageQueryClient()): void {
  if (drawnInAnotherOrganization()) return
  const frame = (detail ?? {}) as RowFrame
  if (frame.type === 'reconnect') return applyRowReconnect(client)
  const { table } = frame
  if (typeof table !== 'string') return
  // The writer's own echo is the write runtime's; a comment's says nothing its answer did not.
  if (isOwnMutation(frame.mutationId)) {
    if (frame.type !== 'comment') void noteChangeEvent(String(frame.mutationId), table, client)
    return
  }
  if (frame.type === 'comment') {
    const recordId = idIn(frame)
    threads.set(`${table}\u0000${recordId}`, { table, recordId })
    return schedule(client)
  }
  const found = covered.get(frame)
  if (found !== undefined) return applyAgain(client, table, frame, found)
  awaiting.add(frame)
  applyFrame(client, table, frame)
}

/** An event an island hands the write runtime: someone else's change, or a write on the bus. */
export const applyBusEvent = (name: string, detail: unknown): unknown =>
  name === 'sovrium:row-event'
    ? applyRowEvent(detail)
    : applyAnnouncedWrite(detail as CrudSuccessDetail)
