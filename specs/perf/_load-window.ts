/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one measured window of the people shapes (`load-people`, `load-saves`,
 * `load-steady`) cost the server, told honestly: the requests it served, the
 * time its statements EXECUTED apart from the time they WAITED for a
 * connection, the busy answers apart by where they were given, and what the
 * server cannot tell yet ("n/a", never 0).
 *
 * WHY. `server-db-ms-per-request` is the record seam's clock, which starts before a
 * statement has a connection, so under a burst it is mostly queueing behind slow sorts.
 * Two rows split it:
 *
 * - **Execution**, on PostgreSQL: `pg_stat_database.active_time`, the time the
 *   database's own backends spent running statements, read before and after
 *   the window (each backend reports it within about 10 s of going idle, so the
 *   reading waits {@link PG_STATS_SETTLE_MS} first). SQLite keeps no such clock:
 *   "n/a".
 * - **Waiting**, from the server's own gauges: `db_pool_waiting` (PostgreSQL) or
 *   `db_sqlite_readers_waiting` (SQLite), integrated over the window: the
 *   statement-milliseconds spent waiting for a connection or a reader. A build
 *   that writes no such gauge reports "n/a".
 *
 * The rig's own metrics reads are not requests: the server counts none of them, and the
 * health probes are left out by route (`parseServerCounters`). The requests are also
 * given by route, so a denominator can be read rather than trusted.
 */

import { seriesSum, serverCountersOf } from './_load-answers'
import type { PerfDialect, PerfRecord } from './_perf-record'

type Samples = ReadonlyMap<string, number> | null

/** The admission classes, as the server labels its queue and refusals. */
export const ADMISSION_CLASSES = [
  'own-action',
  'page-load',
  'background-refresh',
  'export',
] as const

/** How long PostgreSQL's backends may take to report their statement time once idle (10 s, plus margin). */
export const PG_STATS_SETTLE_MS = 11_000

/** The change of a counter series over a window, or null when either reading lacks it. */
export const counterDelta = (
  before: Samples,
  after: Samples,
  name: string,
  ...labels: readonly string[]
): number | null => {
  const was = seriesSum(before, name, ...labels)
  const now = seriesSum(after, name, ...labels)
  return was === null || now === null ? null : now - was
}

/** One class's busy answers over a window, by where the admission line gave them. */
export interface RefusalSplit {
  /** Every busy answer of the class (`http_admission_refused_total`). */
  readonly total: number | null
  /** Those given early, the line seeing it could not reach them in time (`…_refused_early_total`). */
  readonly early: number | null
  /** Those given at the deadline: the total less the early ones. */
  readonly atDeadline: number | null
}

/** A class's busy answers over a window; a series the build does not write is null ("n/a"). */
export const refusalSplit = (before: Samples, after: Samples, place: string): RefusalSplit => {
  const label = `class="${place}"`
  const total = counterDelta(before, after, 'http_admission_refused_total', label)
  const early = counterDelta(before, after, 'http_admission_refused_early_total', label)
  return { total, early, atDeadline: total === null || early === null ? null : total - early }
}

/** A total per request, rounded to a tenth; null with no request or no total. */
export const perRequest = (total: number | null, requests: number): number | null =>
  total === null || requests <= 0 ? null : Math.round((total / requests) * 10) / 10

/** What one answer was, as the rig tells a busy answer apart. */
export type AnswerKind = 'ok' | 'admission-busy' | 'idle-guard' | 'rate-limited' | 'other'

/** The idle guard's own words (`request-idle-cut.ts`): how its `503` is told from the admission line's. */
const IDLE_GUARD_WORDS = 'did not answer this request in time'

/** Classify one answer by its status and, for a `503`, its body. */
export const classifyAnswer = (status: number | 'error', body = ''): AnswerKind => {
  if (status === 'error') return 'other'
  if (status >= 200 && status < 300) return 'ok'
  if (status === 429) return 'rate-limited'
  if (status === 503) return body.includes(IDLE_GUARD_WORDS) ? 'idle-guard' : 'admission-busy'
  return 'other'
}

/** Requests served per route over a window, the harness's probes left out. */
export const requestsByRoute = (before: Samples, after: Samples): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>()
  if (before === null || after === null) return counts
  for (const [key, now] of after) {
    if (!key.startsWith('http_server_request_duration_count{')) continue
    const route = /route="([^"]*)"/.exec(key)?.[1] ?? '?'
    if (/^\/api\/(health|metrics)/.test(route)) continue
    const delta = now - (before.get(key) ?? 0)
    if (delta > 0) counts.set(route, (counts.get(route) ?? 0) + delta)
  }
  return counts
}

/** A metric name for a route (`/api/tables/:tableId/records` → `api-tables-tableid-records`). */
export const routeMetric = (route: string): string =>
  route
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'root'

type Query = (sql: string) => Promise<unknown>

/**
 * PostgreSQL: the time the test database's backends spent executing statements
 * since its start, in ms (`pg_stat_database.active_time`); null on SQLite or when
 * the reading failed. Read after {@link PG_STATS_SETTLE_MS} so idle backends have
 * reported what they ran.
 */
export const pgActiveTimeMs = async (
  query: Query,
  dialect: PerfDialect
): Promise<number | null> => {
  if (dialect !== 'postgres') return null
  await new Promise((resolve) => setTimeout(resolve, PG_STATS_SETTLE_MS))
  try {
    const row = (await query(
      'SELECT active_time AS ms FROM pg_stat_database WHERE datname = current_database()'
    )) as { readonly ms?: number | string | null }
    const value = Number(row.ms)
    return row.ms === null || row.ms === undefined || !Number.isFinite(value) ? null : value
  } catch {
    return null
  }
}

/** The gauge of statements waiting for a connection on this engine. */
export const waitGaugeOf = (dialect: PerfDialect): string =>
  dialect === 'postgres' ? 'db_pool_waiting' : 'db_sqlite_readers_waiting'

/** Everything one window read, to be recorded by {@link recordServerWindow}. */
export interface ServerWindow {
  readonly record: PerfRecord
  readonly scenario: string
  readonly before: Samples
  readonly after: Samples
  /** `pg_stat_database.active_time` before and after, ms (null on SQLite). */
  readonly execBefore: number | null
  readonly execAfter: number | null
  /** The wait gauge integrated over the window, statement-ms (null when the build writes none). */
  readonly waitArea: number | null
  /** The rig's own reads of the metrics endpoint during the window. */
  readonly scrapes: number
  /**
   * The requests the people sent (pages, interactions, saves). The server's own count
   * is higher: a page drawn in parts counts the in-process reads it makes (`/:lang`
   * plus a views and a records read per page), so a figure "per request" divided over
   * it is halved. The `-per-client-request` rows use this.
   */
  readonly clientRequests?: number
}

/** Record a window's server-side rows: requests, the database time split, refusals by class. */
export const recordServerWindow = (window: ServerWindow): void => {
  const { record, scenario, before, after } = window
  record(scenario, 'rig-metrics-reads', window.scrapes)
  if (before !== null && after !== null) {
    const was = serverCountersOf(before)
    const now = serverCountersOf(after)
    const requests = now.requests - was.requests
    record(scenario, 'server-requests', requests)
    for (const [route, count] of requestsByRoute(before, after)) {
      record(scenario, `server-requests-route-${routeMetric(route)}`, count)
    }
    record(
      scenario,
      'server-handler-ms-per-request',
      perRequest(now.handlerMs - was.handlerMs, requests),
      'ms'
    )
    // The record seam's clock: execution AND the wait for a connection. Kept for comparison.
    record(scenario, 'server-db-ms-per-request', perRequest(now.dbMs - was.dbMs, requests), 'ms')
    const exec =
      window.execBefore === null || window.execAfter === null
        ? null
        : Math.round(window.execAfter - window.execBefore)
    record(scenario, 'db-exec-ms', exec, exec === null ? 'n/a' : 'ms')
    const execPer = perRequest(exec, requests)
    record(scenario, 'db-exec-ms-per-request', execPer, execPer === null ? 'n/a' : 'ms')
    record(
      scenario,
      'db-wait-statement-ms',
      window.waitArea,
      window.waitArea === null ? 'n/a' : 'ms'
    )
    const waitPer = perRequest(window.waitArea, requests)
    record(scenario, 'db-wait-ms-per-request', waitPer, waitPer === null ? 'n/a' : 'ms')
    const client = window.clientRequests
    if (client !== undefined) {
      record(scenario, 'client-requests', client)
      record(
        scenario,
        'server-db-ms-per-client-request',
        perRequest(now.dbMs - was.dbMs, client),
        'ms'
      )
      const execClient = perRequest(exec, client)
      record(
        scenario,
        'db-exec-ms-per-client-request',
        execClient,
        execClient === null ? 'n/a' : 'ms'
      )
      const waitClient = perRequest(window.waitArea, client)
      record(
        scenario,
        'db-wait-ms-per-client-request',
        waitClient,
        waitClient === null ? 'n/a' : 'ms'
      )
    }
  }
  for (const place of ADMISSION_CLASSES) {
    const split = refusalSplit(before, after, place)
    record(
      scenario,
      `admission-refused-${place}`,
      split.total,
      split.total === null ? 'n/a' : 'count'
    )
    record(
      scenario,
      `admission-refused-early-${place}`,
      split.early,
      split.early === null ? 'n/a' : 'count'
    )
    record(
      scenario,
      `admission-refused-at-deadline-${place}`,
      split.atDeadline,
      split.atDeadline === null ? 'n/a' : 'count'
    )
  }
}
