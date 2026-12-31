/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type {
  DefaultError,
  InfiniteData,
  QueryKey,
  UseInfiniteQueryOptions,
  UseInfiniteQueryResult,
  UseQueryOptions,
  UseQueryResult,
} from '@tanstack/react-query'

/**
 * The one way an island reads data: a query that says what it reads.
 *
 * Every element of a page that reads data declares two things with its query
 * (`meta`), so a write made anywhere on the page can refresh exactly the
 * elements it concerns (`apply-write.ts`):
 *
 * - `reads`: every table the answer depends on, the tables its lookups,
 *   rollups and linked labels come from included. `'answer'` when only the
 *   answer can tell: the query's data then carries a `reads` list (what an
 *   automation entry point's `X-Sovrium-Read-Set` named), and an answer that
 *   names nothing is read again after any write of the page.
 * - `class`: `rows` for an element that lists records it can be patched in by
 *   id (a grid, a list, a board, a gallery, a calendar, a picker), `derived`
 *   for a figure only the server can compute (a count, a sum, a chart, a
 *   system source). A derived element is never changed before the server
 *   answers; it is read again, once, after. A figure that reads without the
 *   query cache (a sidebar badge) registers the same two facts in
 *   `page-write-state.ts` instead.
 *
 * A `rows` query names the table whose records it holds (`rows.table`), so a
 * write to that table patches it in place. `rows.shape` says where they sit:
 * `records` (the records API's page, `{ records }`, or its pages) or
 * `candidates` (a picker's `{ candidates: [{ value, label }] }`, whose label is
 * the `rows.label` field) or `record` (one record, `{ record }`: a record drawer). Its query key is its question: a field the key
 * names (in its filter, its order) that an edit changes reads it again
 * (`apply-write-rows.ts`); `rows.opaque` says the key cannot tell.
 */

/** What a query's answer depends on, and how a write may change it before the answer. */
export type PlannedReads = {
  readonly reads: readonly string[] | 'answer'
  readonly class: 'rows' | 'derived'
  readonly rows?: {
    readonly table: string
    readonly shape?: 'records' | 'candidates' | 'record'
    readonly label?: string | undefined
    /** Its question names fields the browser cannot read (a view, a search term): asked again after any edit. */
    readonly opaque?: boolean
    /**
     * Its question has no condition only the server can judge (no filter, no
     * search, no view) and keeps the table's own order: someone else's new
     * record goes after its last row, and its total moves by one
     * (`apply-write-remote.ts`). Any other list reads itself again.
     */
    readonly plain?: boolean
  }
  /** A page read ahead of the reader's turn to it (`read-ahead.ts`), not shown yet. */
  readonly ahead?: true
}

/**
 * `useQuery`, with the reads every island query must declare: TanStack's own
 * hook under a narrower type, so no island pays for a wrapper around it.
 */
export const usePlannedQuery: <
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey> & { readonly meta: PlannedReads }
) => UseQueryResult<TData, TError> = useQuery

/** `useInfiniteQuery`, with the reads every island query must declare, under the same terms. */
export const usePlannedInfiniteQuery: <
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: UseInfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam> & {
    readonly meta: PlannedReads
  }
) => UseInfiniteQueryResult<TData, TError> = useInfiniteQuery

/**
 * The tables a table-bound element reads: its own, then the ones the server
 * stamped on its binding (`dataSource.reads`: the tables its linked labels,
 * lookups and rollups come from).
 */
export const tableReads = (
  table: string,
  stamped: readonly string[] | undefined
): readonly string[] => [table, ...(stamped ?? []).filter((name) => name !== table)]

/** What a figure over a table reads: that table and the ones stamped on its binding; none unbound. */
export const figureReads = (
  source: { readonly table?: string | undefined; readonly reads?: readonly string[] } | undefined
): PlannedReads => ({
  reads: source?.table === undefined ? [] : tableReads(source.table, source.reads),
  class: 'derived',
})

// ---------------------------------------------------------------------------
// Pending records: what a row, a card or an event shows while its write is unanswered
// ---------------------------------------------------------------------------

/** The id a created record carries until the server has given it one. */
export const PENDING_ID_PREFIX = 'pending-'

/** How many writes of each record are unanswered, and each field's refusal, by key. */
const pending = new Map<string, number>()
const refusals = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

const recordKey = (table: string, id: unknown, field = ''): string =>
  `${table}\u0000${String(id)}\u0000${field}`

const changed = (): void => {
  version += 1
  listeners.forEach((listener) => listener())
}

/** Count one more (or one fewer) unanswered write of the record `id` of `table`. */
export function setPendingRecord(table: string, id: unknown, on: boolean): void {
  const key = recordKey(table, id)
  const count = Math.max(0, (pending.get(key) ?? 0) + (on ? 1 : -1))
  if (count === 0) pending.delete(key)
  else pending.set(key, count)
  changed()
}

/** The server's words refusing the value of `field` of the record `id`, or none (`undefined`). */
export function setFieldRefusal(
  table: string,
  id: unknown,
  field: string,
  message: string | undefined
): void {
  const key = recordKey(table, id, field)
  if (refusals.get(key) === message) return
  if (message === undefined) refusals.delete(key)
  else refusals.set(key, message)
  changed()
}

const subscribeRecords = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const useRecordStates = (): void => {
  useSyncExternalStore(
    subscribeRecords,
    () => version,
    () => 0
  )
}

/** Whether the record `id` of `table` is being written: a created one always is. */
export function usePendingRecord(table: string | undefined, id: unknown): boolean {
  useRecordStates()
  if (String(id).startsWith(PENDING_ID_PREFIX)) return true
  return table !== undefined && pending.has(recordKey(table, id))
}

/** What the server said of the value of `field` of the record `id` it refused, if it did. */
export function useFieldRefusal(
  table: string | undefined,
  id: unknown,
  field: string | undefined
): string | undefined {
  useRecordStates()
  return table === undefined || field === undefined
    ? undefined
    : refusals.get(recordKey(table, id, field))
}

// ---------------------------------------------------------------------------
// The alias: a write announced on the bus is applied like any other
// ---------------------------------------------------------------------------

// `sovrium:crud-success` is an alias of `applyWrite` (ADR-017), and someone
// else's change to a table the page reads arrives on the page's app connection
// as a `sovrium:row-event` (`render/scripts/app-connection-script.ts`): both are
// applied by the write runtime, loaded on the first one through the module
// that applies other people's changes (`apply-write-remote.ts`,
// `applyBusEvent`), so the write entry point itself never carries that code.
// Installed by the first reader that loads, so a page with nothing to refresh
// never loads it; one listener per event, written with the DOM's own listener
// so that each reading island carries as little of it as possible.
//
// The events are applied in the order they came: the runtime is loaded ONCE,
// and every event waits on that one load, whose waiters run first come, first
// served. An `import()` per event lets the browser settle a later event's load
// before an earlier one's, and a record's older values, applied after its
// newer ones, would stand.

/** Hand each event of the bus on `target` to the runtime `load` brings, in the order they came. */
export const listenWriteBus = (
  target: Pick<EventTarget, 'addEventListener'> | undefined,
  load: () => Promise<{ readonly applyBusEvent: (name: string, detail: unknown) => unknown }>
): void => {
  let runtime: ReturnType<typeof load> | undefined
  ;(['sovrium:crud-success', 'sovrium:row-event'] as const).forEach((name) =>
    target?.addEventListener(name, (event) => {
      void (runtime ??= load()).then((module) =>
        module.applyBusEvent(name, (event as CustomEvent<unknown>).detail)
      )
    })
  )
}

listenWriteBus(globalThis.document, () => import('./apply-write-remote'))
