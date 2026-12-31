/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Per-request page timings, written as a `Server-Timing` header.
 *
 * The header middleware (`server/middleware/server-timing-header.ts`) opens a
 * box per request; the seams that already observe a page's work report into
 * it:
 *
 *  - the page renderer's Layer times the whole render (`page`) and every read
 *    through the page's data reader (`data`), naming each table read;
 *  - a render read of a read endpoint (`api/runtime/page-endpoint-readers.ts`)
 *    times itself (`readmodel`) and names the endpoint AS CONFIGURED when its
 *    caller knows it;
 *  - the DB access-layer seam (`db-query-trace.ts`) reports each table read
 *    with its operation and table.
 *
 * ## Why not read the spans
 *
 * With no trace exporter set, the spans those seams open are dropped
 * unreferenced, and the header must work on an instance with no trace
 * backend. So the box collects independently, the same way and for the same
 * reason as the query counter (`db-query-counter.ts`, whose docstring argues
 * why an `AsyncLocalStorage` box is the one mechanism that reaches both the
 * Effect fibers and the plain promise code of a request).
 *
 * ## Phases are wall-clock unions
 *
 * Each phase is the length of the UNION of its intervals, so two reads in
 * parallel count once, and no phase can be longer than `total` (the request's
 * start to the moment the header is written). `render` is the page render less
 * its data resolution: drawing the HTML once the data is in hand.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { Duration, Effect } from 'effect'

/** The phases a page answer reports, in the order they are written. */
type PhaseName = 'data' | 'readmodel' | 'page'

/** One interval of work, in `performance.now()` milliseconds. */
interface Interval {
  readonly start: number
  readonly end: number
}

/** One detail entry: a table read, an endpoint called, or an answer served from memory. */
interface DetailEntry {
  readonly name: 'table' | 'endpoint' | 'cache'
  readonly dur: number
  readonly desc: string
}

/** Mutable per-request box: its two lists are replaced, never edited in place. */
interface TimingBox {
  readonly startedAt: number
  /** The box of the request that dispatched this one in process (a page's own read), if any. */
  readonly parent: TimingBox | undefined
  phases: ReadonlyMap<PhaseName, readonly Interval[]>
  details: readonly DetailEntry[]
}

const storage = new AsyncLocalStorage<TimingBox>()

const newBox = (startedAt: number): TimingBox => ({
  startedAt,
  parent: storage.getStore(),
  phases: new Map(),
  details: [],
})

const addInterval = (box: TimingBox, phase: PhaseName, interval: Interval): void => {
  box.phases = new Map([...box.phases, [phase, [...(box.phases.get(phase) ?? []), interval]]])
}

const addDetail = (box: TimingBox, entry: DetailEntry): void => {
  box.details = [...box.details, entry]
}

/**
 * Time `run` as one interval of `phase` in the current request's box. A plain
 * pass-through outside a timed request (boot, a background render, a test).
 * The interval is recorded whether `run` resolves or rejects.
 */
export const timeServerTimingPhase = async <A>(
  phase: 'page',
  run: () => Promise<A>
): Promise<A> => {
  const box = storage.getStore()
  if (box === undefined) return run()
  const start = performance.now()
  try {
    return await run()
  } finally {
    addInterval(box, phase, { start, end: performance.now() })
  }
}

/**
 * The page reader's methods that read one table, the table being their first
 * argument, by the operation the per-table detail entry names.
 */
const TABLE_READS: Readonly<Record<string, string>> = {
  fetchRecords: 'select',
  fetchSingleRecord: 'select',
  countRecords: 'count',
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'then') === 'function'

/** One reader method, timed as a `data` interval of the request it is called in. */
const timedMethod =
  (reader: object, key: string, method: (...args: readonly unknown[]) => unknown) =>
  (...args: readonly unknown[]): unknown => {
    const box = storage.getStore()
    const start = performance.now()
    const result = Reflect.apply(method, reader, args)
    if (box === undefined || !isThenable(result)) return result
    const settle = (): void => {
      const end = performance.now()
      addInterval(box, 'data', { start, end })
      const operation = TABLE_READS[key]
      const table = args[0]
      if (operation !== undefined && typeof table === 'string') {
        addDetail(box, { name: 'table', dur: end - start, desc: `${operation} ${table}` })
      }
    }
    return Promise.resolve(result).finally(settle)
  }

/**
 * The page renderer's data reader, every asynchronous read through it timed as
 * an interval of the request's `data` phase, and each table read (`fetchRecords`,
 * `fetchSingleRecord`, `countRecords`) named by its operation and table. Values
 * that are not functions, and reads that answer synchronously, pass unchanged.
 */
export const timedPageReader = <T extends object>(reader: T): T =>
  Object.fromEntries(
    Object.entries(reader).map(([key, value]) => [
      key,
      typeof value === 'function' ? timedMethod(reader, key, value) : value,
    ])
  ) as T

/**
 * Record one read through a read endpoint: a `readmodel` interval, and — when
 * the caller knows the endpoint as configured — a detail entry naming it. The
 * endpoint must be the CONFIGURED template (`/api/tables/x/records/:id`), never
 * the address the request filled in: the latter carries record ids.
 */
export const recordServerTimingEndpointRead = (
  interval: Interval,
  configuredEndpoint: string | undefined
): void => {
  const box = storage.getStore()
  if (box === undefined) return
  addInterval(box, 'readmodel', interval)
  if (configuredEndpoint !== undefined) {
    addDetail(box, {
      name: 'endpoint',
      dur: interval.end - interval.start,
      desc: configuredEndpoint,
    })
  }
}

/** Record one table read or write: a detail entry naming its operation and table. */
export const recordServerTimingTableRead = (
  operation: string,
  table: string,
  durationMs: number
): void => {
  const box = storage.getStore()
  if (box !== undefined)
    addDetail(box, { name: 'table', dur: durationMs, desc: `${operation} ${table}` })
}

/**
 * Record one answer served from memory rather than read: a detail entry
 * naming what was read (`cache;desc="hit <table>"`). Like every detail entry
 * it is written only for a reader allowed the detail.
 */
export const recordServerTimingCacheHit = (label: string): void => {
  const entry: DetailEntry = { name: 'cache', dur: 0, desc: `hit ${label}` }
  // A page reads its own API in process, each read under a box of its own: the
  // hit is told to the page's box as well, the one whose header is written.
  const tell = (box: TimingBox | undefined): void => {
    if (box === undefined) return
    addDetail(box, entry)
    tell(box.parent)
  }
  tell(storage.getStore())
}

/**
 * Time a table read Effect into the request's page timings, naming its
 * operation and table. Preserves the Effect's success, error and requirements;
 * a failed read reports nothing.
 */
export const withServerTimingTableEntry = <A, E, R>(
  operation: string,
  table: string,
  read: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
  Effect.timed(read).pipe(
    Effect.tap(([elapsed]) =>
      Effect.sync(() => recordServerTimingTableRead(operation, table, Duration.toMillis(elapsed)))
    ),
    Effect.map(([, result]) => result)
  )

/** The length of the union of `intervals`. */
export const unionLength = (intervals: readonly Interval[]): number =>
  intervals
    .toSorted((a, b) => a.start - b.start)
    .reduce<{ readonly length: number; readonly reach: number }>(
      (acc, { start, end }) => {
        const from = Math.max(start, acc.reach)
        return end > from
          ? { length: acc.length + (end - from), reach: end }
          : { length: acc.length, reach: Math.max(acc.reach, end) }
      },
      { length: 0, reach: Number.NEGATIVE_INFINITY }
    ).length

/** A duration as the header writes it: milliseconds, one decimal, never negative. */
const millis = (value: number): string => (Math.max(0, Math.round(value * 10)) / 10).toString()

/** A `desc` value as a quoted string, its quotes and backslashes escaped. */
export const quotedDescription = (desc: string): string =>
  `"${desc.replace(/[\\"]/g, (character) => `\\${character}`)}"`

/** What one request's box holds when its header is written. */
export interface ServerTimingSnapshot {
  readonly totalMs: number
  readonly phases: ReadonlyMap<PhaseName, readonly Interval[]>
  readonly details: readonly DetailEntry[]
}

/**
 * The `Server-Timing` value of a snapshot: the phases always (`total`, `data`,
 * `readmodel` when an endpoint was read, `render`), then — only when
 * `withDetail` — one entry per table read and per endpoint called.
 */
export const serverTimingHeaderOf = (
  snapshot: ServerTimingSnapshot,
  withDetail: boolean
): string => {
  const lengthOf = (phase: PhaseName): number | undefined => {
    const intervals = snapshot.phases.get(phase)
    return intervals === undefined ? undefined : unionLength(intervals)
  }
  const data = lengthOf('data')
  const readmodel = lengthOf('readmodel')
  const page = lengthOf('page')
  const render = page === undefined ? undefined : Math.max(0, page - (data ?? 0))
  const phases: readonly (readonly [string, number | undefined])[] = [
    ['total', snapshot.totalMs],
    ['data', data],
    ['readmodel', readmodel],
    ['render', render],
  ]
  const phaseEntries = phases.flatMap(([name, dur]) =>
    dur === undefined ? [] : [`${name};dur=${millis(Math.min(dur, snapshot.totalMs))}`]
  )
  const detailEntries = withDetail
    ? snapshot.details.map(
        ({ name, dur, desc }) => `${name};dur=${millis(dur)};desc=${quotedDescription(desc)}`
      )
    : []
  return [...phaseEntries, ...detailEntries].join(', ')
}

/**
 * Run `body` under a fresh timing box and hand back its value with a reader of
 * the box: called when the answer is built, it measures `total` up to that
 * moment.
 */
export const withServerTimingBox = async <A>(
  body: () => Promise<A>
): Promise<{ readonly value: A; readonly snapshot: () => ServerTimingSnapshot }> => {
  const box = newBox(performance.now())
  const value = await storage.run(box, body)
  return {
    value,
    snapshot: () => ({
      totalMs: performance.now() - box.startedAt,
      phases: box.phases,
      details: box.details,
    }),
  }
}
