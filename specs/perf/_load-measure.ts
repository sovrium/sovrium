/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the `load-*` shapes measure on one heavy page, beyond the counts the
 * data-loading shapes hold: the rows the server read, the bytes it sent, the
 * time it spent, and what the browser did with it (script bytes, long tasks,
 * DOM size).
 *
 * The `load-*` shapes are report-only: none of their metric names is held to a
 * ceiling. They exist to find where a large app spends, not to gate a change.
 *
 * How one scenario is framed, so a slow scenario is attributed to itself:
 *
 * - **Quiet start.** Before it starts, the scenario waits until the server answers a
 *   trivial read (`/api/health`) in under {@link QUIET_PROBE_FAST_MS}, and records how
 *   long that took as `quiet-wait-ms`. So a scenario that follows a slow one does not
 *   pay for it.
 * - **Load average** of the machine at its start and end (`loadavg-start`,
 *   `loadavg-end`): a clock is read beside the load it was taken under.
 * - **Load gate.** A window starts only once that load is at or under the
 *   gate ({@link loadGateMax}, 10 unless `--load-max` says otherwise); past
 *   {@link loadGateWaitMs} it is refused (`load-gate-refused`), never measured.
 * - **Server time.** The server's own handler time and database time over the
 *   scenario, read from its metrics endpoint before and after
 *   (`server-handler-ms`, `server-db-ms`). The data API carries no
 *   `Server-Timing`, so this is the only server-side clock an API call has.
 *   `wall - server-handler-ms` is the time the request waited to be served.
 * - **Timeouts are data.** An answer slower than {@link LOAD_TIMEOUT_MS} is
 *   recorded as `timed-out: 1` with the time waited, never a blank cell.
 * - **Load and scroll apart.** A page's `load-*` counts are read before any
 *   scroll; the scroll pass's own requests and DOM are its `scroll-*` counts,
 *   with `scroll-capped: 1` when it stopped at its step cap.
 * - **A request list** of every page load, with each request's phase, rows,
 *   statements and duration (`perf-requests.jsonl`).
 */

import { loadavg } from 'node:os'
import {
  documentFacts,
  scrollThrough,
  startNetworkLog,
  waitForQuiet,
  type RequestEntry,
  type ScrollPass,
} from './_perf-measure'
import { perfMode, type PerfRecord } from './_perf-record'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

/**
 * The longest one answer, one page settle or one scroll position is waited for. Two
 * minutes and a half lets a two-minute answer be measured rather than cut.
 */
export const LOAD_TIMEOUT_MS = 150_000

/** A health read faster than this means the server is free. */
export const QUIET_PROBE_FAST_MS = 200

/** The longest a scenario waits for a quiet server before it starts anyway. */
export const QUIET_WAIT_LIMIT_MS = 300_000

/**
 * The metrics endpoint's token on the load shapes' own servers. A test value:
 * the servers are local, throwaway, and bound to the loopback address.
 */
export const LOAD_METRICS_TOKEN = 'perf-load-metrics-token-0123456789abcdef'

/**
 * The environment every load server starts with: statement and row headers,
 * the metrics endpoint (its HTTP counters run only while it is on), and an
 * address ceiling the probes cannot reach.
 */
export const LOAD_SERVER_ENV: Readonly<Record<string, string>> = {
  SOVRIUM_DB_QUERY_HEADER: 'on',
  SOVRIUM_METRICS_TOKEN: LOAD_METRICS_TOKEN,
  API_IP_RATE_LIMIT: '1000000',
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const round = (value: number): number | null =>
  Number.isFinite(value) ? Math.round(value * 10) / 10 : null

/** The machine's one-minute load average. */
export const loadAverage = (): number => Math.round((loadavg()[0] ?? 0) * 100) / 100

/**
 * The load gate: the most one-minute load average a measured window may start
 * under (`--load-max` of `perf:check`, passed as this variable).
 *
 * WHY. The same code gives very different figures depending only on what else the
 * machine runs; only runs below about load 10 agree with each other. A window started
 * above the gate is not a result, so the rig refuses to start it rather than record a
 * figure someone will read as one.
 */
export const LOAD_GATE_MAX_ENV = 'SOVRIUM_PERF_LOAD_MAX'

/** How long a window waits for the load to fall under the gate before it is refused. */
export const LOAD_GATE_WAIT_ENV = 'SOVRIUM_PERF_LOAD_WAIT_S'

export const DEFAULT_LOAD_GATE_MAX = 10
/**
 * Short on purpose: the run holds the machine-wide lock while a window waits, so a long
 * wait blocks every sweep queued behind it. The long wait for quiet happens in
 * `perf:check`, before the lock.
 */
export const DEFAULT_LOAD_GATE_WAIT_S = 60

const positiveNumber = (raw: string | undefined, fallback: number): number => {
  const value = Number((raw ?? '').trim())
  return (raw ?? '').trim() !== '' && Number.isFinite(value) && value > 0 ? value : fallback
}

/** The gate's threshold: the variable when it holds a positive number, else 10. */
export const loadGateMax = (raw: string | undefined = process.env[LOAD_GATE_MAX_ENV]): number =>
  positiveNumber(raw, DEFAULT_LOAD_GATE_MAX)

/** How long a window waits under the gate, in ms: the variable in seconds, else one minute. */
export const loadGateWaitMs = (raw: string | undefined = process.env[LOAD_GATE_WAIT_ENV]): number =>
  positiveNumber(raw, DEFAULT_LOAD_GATE_WAIT_S) * 1000

/** Whether a window may start under `load`: at or under the gate. */
export const loadGateOpen = (load: number, max: number): boolean => load <= max

/** A window the load gate refused to start: the scenarios after it are not run. */
export class LoadGateRefused extends Error {
  constructor(
    readonly scenario: string,
    readonly load: number,
    readonly max: number
  ) {
    super(
      `perf ${scenario}: the machine's load stayed at ${load}, above the gate of ${max}; the window was not started (a run above the gate is not a result)`
    )
    this.name = 'LoadGateRefused'
  }
}

/**
 * Whether the run's windows are load-gated: timed runs only. A count (rows,
 * statements, answers by status) does not depend on the machine's load.
 */
export const loadGated = (mode: 'counts' | 'timed' = perfMode()): boolean => mode === 'timed'

/**
 * Hold a timed window's start until the machine's load is at or under the
 * gate, recording the gate, the wait and the load it started under; past the
 * wait, record the refusal and throw {@link LoadGateRefused}. A counts run is
 * not gated (`load-gate-max` is not recorded).
 */
export const passLoadGate = async (
  record: PerfRecord,
  scenario: string,
  prefix = ''
): Promise<void> => {
  if (!loadGated()) return
  const max = loadGateMax()
  const started = performance.now()
  record(scenario, `${prefix}load-gate-max`, max)
  for (;;) {
    const load = loadAverage()
    if (loadGateOpen(load, max)) break
    if (performance.now() - started > loadGateWaitMs()) {
      record(scenario, `${prefix}load-gate-refused`, 1)
      record(scenario, `${prefix}load-gate-load`, load)
      throw new LoadGateRefused(scenario, load, max)
    }
    await sleep(5000)
  }
  record(scenario, `${prefix}load-gate-wait-ms`, Math.round(performance.now() - started), 'ms')
}

/** Record and print the machine's load at one edge of a measured window. */
export const recordWindowLoad = (
  record: PerfRecord,
  scenario: string,
  edge: 'start' | 'end',
  name = `loadavg-${edge}`
): number => {
  const load = loadAverage()
  record(scenario, name, load)
  console.log(`perf ${scenario}: load ${load} at the window's ${edge}`)
  return load
}

type RequestOptions = Parameters<APIRequestContext['get']>[1]

/** The page's request context with the load timeout on every call. */
export interface LoadApi {
  readonly get: (url: string, options?: RequestOptions) => Promise<APIResponse>
  readonly post: (url: string, options?: RequestOptions) => Promise<APIResponse>
  readonly patch: (url: string, options?: RequestOptions) => Promise<APIResponse>
}

export const loadApi = (page: Page): LoadApi => {
  const request = page.request
  return {
    get: (url, options = {}) => request.get(url, { timeout: LOAD_TIMEOUT_MS, ...options }),
    post: (url, options = {}) => request.post(url, { timeout: LOAD_TIMEOUT_MS, ...options }),
    patch: (url, options = {}) => request.patch(url, { timeout: LOAD_TIMEOUT_MS, ...options }),
  }
}

/** What one header reader needs of a page or API response. */
interface WithHeaders {
  readonly headers: () => Record<string, string>
}

/** Read one number from a response header, or null when it is absent. */
export const headerNumber = (response: WithHeaders, name: string): number | null => {
  const raw = response.headers()[name]
  if (raw === undefined) return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

/** One entry's duration from a `Server-Timing` header (`total;dur=12.3`), or null. */
export const serverTiming = (response: WithHeaders, entry: string): number | null => {
  const raw = response.headers()['server-timing']
  if (raw === undefined) return null
  for (const part of raw.split(',')) {
    const [name, ...params] = part.trim().split(';')
    if (name !== entry) continue
    const dur = params.find((param) => param.trim().startsWith('dur='))
    if (dur === undefined) return null
    const value = Number(dur.trim().slice(4))
    return Number.isFinite(value) ? Math.round(value * 10) / 10 : null
  }
  return null
}

/** The server's cumulative counters, as its metrics endpoint shows them. */
export interface ServerCounters {
  /** Handler time of every request but the probes', in ms. */
  readonly handlerMs: number
  readonly requests: number
  /** Time spent in table reads and writes at the record seam, in ms. */
  readonly dbMs: number
  readonly dbCalls: number
}

/** Routes the harness itself calls between scenarios: never part of what a scenario cost. */
const PROBE_ROUTE = /route="\/api\/(health|metrics)[^"]*"/

/** Sum the server counters out of a Prometheus text answer. */
export const parseServerCounters = (text: string): ServerCounters => {
  let handlerSeconds = 0
  let requests = 0
  let dbSeconds = 0
  let dbCalls = 0
  for (const line of text.split('\n')) {
    const match = /^([a-z_]+)(\{[^}]*\})?\s+([0-9.eE+-]+)$/.exec(line.trim())
    if (match === null) continue
    const [, name, labels = '', raw] = match
    const value = Number(raw)
    if (!Number.isFinite(value)) continue
    if (name === 'http_server_request_duration_sum' && !PROBE_ROUTE.test(labels)) {
      handlerSeconds += value
    } else if (name === 'http_server_request_duration_count' && !PROBE_ROUTE.test(labels)) {
      requests += value
    } else if (name === 'db_query_duration_sum') {
      dbSeconds += value
    } else if (name === 'db_query_duration_count') {
      dbCalls += value
    }
  }
  return {
    handlerMs: Math.round(handlerSeconds * 10_000) / 10,
    requests,
    dbMs: Math.round(dbSeconds * 10_000) / 10,
    dbCalls,
  }
}

/** The server's counters now, or null when the endpoint is off or does not answer. */
const readServerCounters = async (page: Page): Promise<ServerCounters | null> => {
  try {
    const response = await page.request.get('/api/metrics', {
      headers: { Authorization: `Bearer ${LOAD_METRICS_TOKEN}` },
      timeout: LOAD_TIMEOUT_MS,
    })
    if (!response.ok()) return null
    return parseServerCounters(await response.text())
  } catch {
    return null
  }
}

/** One health read's duration, or null when it failed. */
const healthProbe = async (page: Page): Promise<number | null> => {
  const started = performance.now()
  try {
    await page.request.get('/api/health', { timeout: LOAD_TIMEOUT_MS })
    return performance.now() - started
  } catch {
    return null
  }
}

/**
 * Wait until the server answers a health read fast, so the scenario that
 * follows starts on a free server; record how long that took.
 */
export const waitForQuietServer = async (
  page: Page,
  record: PerfRecord,
  scenario: string,
  prefix = ''
): Promise<void> => {
  const started = performance.now()
  let timedOut = false
  for (;;) {
    const probe = await healthProbe(page)
    if (probe !== null && probe < QUIET_PROBE_FAST_MS) break
    if (performance.now() - started > QUIET_WAIT_LIMIT_MS) {
      timedOut = true
      break
    }
    await sleep(250)
  }
  record(scenario, `${prefix}quiet-wait-ms`, Math.round(performance.now() - started), 'ms')
  if (timedOut) record(scenario, `${prefix}quiet-timeout`, 1)
  await passLoadGate(record, scenario, prefix)
}

/**
 * Frame one measured stretch: quiet server first, then the load average and
 * the server's counters around the body. Metric names take `prefix` before and
 * `suffix` after (`cold-server-handler-ms`, `server-handler-ms-repeat`).
 */
const framed = async <T>(
  frame: {
    readonly page: Page
    readonly record: PerfRecord
    readonly scenario: string
    readonly prefix?: string
    readonly suffix?: string
  },
  body: () => Promise<T>
): Promise<T> => {
  const { page, record, scenario, prefix = '', suffix = '' } = frame
  const name = (metric: string) => `${prefix}${metric}${suffix}`
  await waitForQuietServer(page, record, scenario, prefix)
  recordWindowLoad(record, scenario, 'start', name('loadavg-start'))
  const before = await readServerCounters(page)
  const result = await body()
  const after = await readServerCounters(page)
  recordWindowLoad(record, scenario, 'end', name('loadavg-end'))
  if (before !== null && after !== null) {
    record(scenario, name('server-handler-ms'), round(after.handlerMs - before.handlerMs), 'ms')
    record(scenario, name('server-requests'), after.requests - before.requests)
    record(scenario, name('server-db-ms'), round(after.dbMs - before.dbMs), 'ms')
    record(scenario, name('server-db-calls'), after.dbCalls - before.dbCalls)
  }
  return result
}

/**
 * Installed before every document: collects long tasks and long animation
 * frames from the first script on, and raises the resource-timing buffer
 * (250 entries by default) so a page of many chunks is counted whole.
 */
export const installLongTaskProbe = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const store = { count: 0, total: 0, loafBlocking: 0, loafScript: 0 }
    ;(window as unknown as { __perfLongTasks: typeof store }).__perfLongTasks = store
    try {
      performance.setResourceTimingBufferSize(10_000)
    } catch {
      // Kept at the default; `resource-entries` shows when it filled.
    }
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          store.count += 1
          store.total += entry.duration
        }
      }).observe({ type: 'longtask', buffered: true })
    } catch {
      // A browser without long-task timing reports zero.
    }
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as unknown as {
          blockingDuration?: number
          scripts?: { duration: number }[]
        }[]) {
          store.loafBlocking += entry.blockingDuration ?? 0
          for (const script of entry.scripts ?? []) store.loafScript += script.duration
        }
      }).observe({ type: 'long-animation-frame', buffered: true })
    } catch {
      // A browser without long-animation-frame timing reports zero.
    }
  })
}

/** One resource the browser fetched, with its decoded and transferred size. */
interface ResourceSize {
  readonly url: string
  readonly script: boolean
  readonly decoded: number
  readonly transfer: number
}

/** What the browser fetched and did, read from its own timing entries. */
const browserFacts = (page: Page) =>
  page.evaluate(() => {
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
    const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    const long = (
      window as unknown as {
        __perfLongTasks?: { count: number; total: number; loafBlocking: number; loafScript: number }
      }
    ).__perfLongTasks ?? { count: 0, total: 0, loafBlocking: 0, loafScript: 0 }
    return {
      resources: resources.map((entry) => ({
        url: entry.name,
        script: entry.initiatorType === 'script' || /\.m?js(\?|$)/.test(entry.name),
        decoded: entry.decodedBodySize || 0,
        transfer: entry.transferSize || 0,
      })),
      ttfb: nav === undefined ? Number.NaN : nav.responseStart - nav.requestStart,
      domContentLoaded: nav === undefined ? Number.NaN : nav.domContentLoadedEventEnd,
      load: nav === undefined ? Number.NaN : nav.loadEventEnd,
      longTasks: long.count,
      longTaskMs: Math.round(long.total),
      loafBlockingMs: Math.round(long.loafBlocking),
      loafScriptMs: Math.round(long.loafScript),
      domNodes: document.getElementsByTagName('*').length,
    }
  })

type BrowserFacts = Awaited<ReturnType<typeof browserFacts>>

/** The API requests the new document sent after its own answer arrived. */
const sentAfter = (entries: readonly RequestEntry[]): readonly RequestEntry[] => {
  const document = entries.findLast(
    (entry) => entry.kind === 'document' && entry.answeredSeq !== undefined
  )
  const from = document?.answeredSeq ?? 0
  return entries.filter((entry) => entry.kind !== 'document' && entry.seq > from)
}

/**
 * The most API requests in flight at once. 1 with several requests means the
 * page sent them one after another, each waiting for the previous answer.
 */
export const maxParallel = (entries: readonly RequestEntry[]): number => {
  const api = entries.filter((e) => e.kind !== 'asset' && e.kind !== 'document')
  let best = 0
  for (const entry of api) {
    const end = entry.endedAt ?? Number.POSITIVE_INFINITY
    const overlapping = api.filter(
      (other) => other.startedAt <= entry.startedAt && (other.endedAt ?? Infinity) > entry.startedAt
    ).length
    if (end > entry.startedAt) best = Math.max(best, overlapping)
  }
  return best
}

/**
 * A records read of a table, through the table or one of its views
 * (`/api/tables/:t/records`, `/api/tables/:t/views/:v/records`). The shared
 * `kindOf` counts only the first; the load shapes count both.
 */
const RECORDS_READ = /^\/api\/tables\/[^/]+\/(?:views\/[^/]+\/)?records(?:\/|$)/
const AGGREGATE_READ = /^\/api\/tables\/[^/]+\/(?:views\/[^/]+\/)?aggregate(?:\/|$)/

const isApi = (entry: RequestEntry): boolean => entry.kind !== 'asset' && entry.kind !== 'document'

/** The counts of one stretch of a load, read-aheads apart from the page's own reads. */
const stretchCounts = (entries: readonly RequestEntry[], resources: readonly ResourceSize[]) => {
  const api = entries.filter(isApi)
  const own = api.filter((entry) => !entry.prefetch)
  const ahead = api.filter((entry) => entry.prefetch)
  const urls = (list: readonly RequestEntry[]) => new Set(list.map((entry) => entry.url))
  const bytesOf = (set: ReadonlySet<string>) =>
    resources.filter((r) => set.has(r.url)).reduce((sum, r) => sum + r.decoded, 0)
  const getReads = own.filter((entry) => entry.method === 'GET')
  return {
    api: own.length,
    readAhead: ahead.length,
    records: getReads.filter((entry) => RECORDS_READ.test(entry.path)).length,
    aggregate: getReads.filter((entry) => AGGREGATE_READ.test(entry.path)).length,
    batches: own.filter((entry) => entry.path === '/api/reads').length,
    sql: own.reduce((sum, entry) => sum + (entry.dbQueries ?? 0), 0),
    readAheadSql: ahead.reduce((sum, entry) => sum + (entry.dbQueries ?? 0), 0),
    rows: own.reduce((sum, entry) => sum + (entry.dbRows ?? 0), 0),
    readAheadRows: ahead.reduce((sum, entry) => sum + (entry.dbRows ?? 0), 0),
    bytes: bytesOf(urls(own)),
    readAheadBytes: bytesOf(urls(ahead)),
    maxParallel: maxParallel(own),
    unanswered: api.filter((entry) => entry.endedAt === undefined).length,
    failed: api.filter((entry) => entry.status !== undefined && entry.status >= 400).length,
  }
}

const scriptSizes = (facts: BrowserFacts) => {
  const scripts = facts.resources.filter((r) => r.script)
  return {
    files: scripts.length,
    decoded: scripts.reduce((sum, r) => sum + r.decoded, 0),
    transfer: scripts.reduce((sum, r) => sum + r.transfer, 0),
  }
}

/** A short, one-line excerpt of an answer body, for a status that is a finding. */
const excerptOf = async (response: { readonly text: () => Promise<string> }): Promise<string> =>
  (await response.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)

/** A timeout error from Playwright, by its message. */
const isTimeout = (error: unknown): boolean => /timeout/i.test(String(error))

/**
 * Load `path` once, let it settle, record what the load cost; then scroll it
 * through and record what the scroll added, apart. Recorded under
 * `<scenario>` and `pass` (`cold`: the first time this server serves the page;
 * `warm`: the second). Returns the HTTP status (0 for no answer) so a caller
 * can stop after a page that failed.
 */
export const measureHeavyLoad = async (
  page: Page,
  target: { readonly path: string; readonly scenario: string },
  pass: 'cold' | 'warm',
  record: PerfRecord
): Promise<number> => {
  const { path, scenario } = target
  const p = (metric: string) => `${pass}-${metric}`
  const log = startNetworkLog(page)
  const started = Date.now()
  const writeList = (phases: Map<RequestEntry, string>, notes: Record<string, string> = {}) =>
    record.requests(
      `${scenario}#${pass}`,
      {
        startedAt: log.startedAt,
        sockets: log.sockets,
        entries: log.entries.map((entry) => ({ ...entry, phase: phases.get(entry) ?? 'document' })),
      },
      notes
    )
  let response: Awaited<ReturnType<Page['goto']>>
  try {
    response = await page.goto(path, { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS })
  } catch (error) {
    record(scenario, p(isTimeout(error) ? 'timed-out' : 'error'), 1)
    record(scenario, p('waited-ms'), Date.now() - started, 'ms')
    writeList(new Map(), { error: String(error).slice(0, 300) })
    log.stop()
    return 0
  }
  const status = response?.status() ?? 0
  if (response === null || status !== 200) {
    record(scenario, p('status'), status)
    record(scenario, p('status-ms'), Date.now() - started, 'ms')
    const body = response === null ? '' : await excerptOf(response)
    console.log(`perf ${scenario} ${pass}: status ${status}: ${body}`)
    writeList(new Map(), { [`${pass}-status`]: String(status), [`${pass}-body`]: body })
    log.stop()
    return status
  }
  const html = await response.text()
  let loadTimedOut = 0
  await waitForQuiet(page, log, 0, LOAD_TIMEOUT_MS).catch(() => {
    loadTimedOut = 1
  })
  const settledMs = Date.now() - started
  const loadEntries = sentAfter(log.entries)
  const loadSet = new Set(loadEntries)
  const atLoad = await browserFacts(page)

  const scrollStarted = Date.now()
  let scroll: ScrollPass | undefined
  let scrollTimedOut = 0
  try {
    scroll = await scrollThrough(page, log, LOAD_TIMEOUT_MS)
  } catch {
    scrollTimedOut = 1
  }
  const scrollMs = Date.now() - scrollStarted
  const scrollEntries = sentAfter(log.entries).filter((entry) => !loadSet.has(entry))
  const atEnd = await browserFacts(page)
  const phases = new Map<RequestEntry, string>([
    ...loadEntries.map((entry) => [entry, 'load'] as const),
    ...scrollEntries.map((entry) => [entry, 'scroll'] as const),
  ])
  writeList(phases)
  log.stop()

  const facts = documentFacts(html)
  const load = stretchCounts(loadEntries, atLoad.resources)
  const scrolled = stretchCounts(scrollEntries, atEnd.resources)
  const scriptsAtLoad = scriptSizes(atLoad)

  record(scenario, p('status'), status)
  // The server's side of the document.
  record(scenario, p('doc-sql-statements'), headerNumber(response, 'x-sovrium-db-queries'))
  record(scenario, p('doc-rows-read'), headerNumber(response, 'x-sovrium-db-rows'))
  record(scenario, p('doc-server-total'), serverTiming(response, 'total'), 'ms')
  record(scenario, p('doc-server-data'), serverTiming(response, 'data'), 'ms')
  record(scenario, p('html-bytes'), facts.htmlBytes, 'bytes')
  record(scenario, p('island-props-bytes'), facts.islandPropsBytes, 'bytes')
  record(scenario, p('islands'), facts.islands)
  record(scenario, p('drawn-islands'), facts.drawnIslands)
  // What the page asked for once it arrived, before any scroll.
  record(scenario, p('load-api-requests'), load.api)
  record(scenario, p('load-records-reads'), load.records)
  record(scenario, p('load-aggregate-reads'), load.aggregate)
  record(scenario, p('load-read-batches'), load.batches)
  record(scenario, p('load-api-sql-statements'), load.sql)
  record(scenario, p('load-api-rows-read'), load.rows)
  record(scenario, p('load-api-response-bytes'), load.bytes, 'bytes')
  record(scenario, p('load-api-max-parallel'), load.maxParallel)
  record(scenario, p('load-api-failed'), load.failed)
  record(scenario, p('load-unanswered'), load.unanswered)
  record(scenario, p('load-readahead-requests'), load.readAhead)
  record(scenario, p('load-readahead-sql-statements'), load.readAheadSql)
  record(scenario, p('load-readahead-rows-read'), load.readAheadRows)
  record(scenario, p('load-readahead-bytes'), load.readAheadBytes, 'bytes')
  record(scenario, p('load-settle-timed-out'), loadTimedOut)
  record(scenario, p('settled'), settledMs, 'ms')
  // The browser's side at load.
  record(scenario, p('js-files'), scriptsAtLoad.files)
  record(scenario, p('js-bytes-decoded'), scriptsAtLoad.decoded, 'bytes')
  record(scenario, p('js-bytes-transfer'), scriptsAtLoad.transfer, 'bytes')
  record(scenario, p('resource-entries'), atLoad.resources.length)
  record(scenario, p('ttfb'), round(atLoad.ttfb), 'ms')
  record(scenario, p('dom-content-loaded'), round(atLoad.domContentLoaded), 'ms')
  record(scenario, p('load-event'), round(atLoad.load), 'ms')
  record(scenario, p('load-long-tasks'), atLoad.longTasks)
  record(scenario, p('load-long-task-ms'), atLoad.longTaskMs, 'ms')
  record(scenario, p('load-loaf-blocking-ms'), atLoad.loafBlockingMs, 'ms')
  record(scenario, p('load-loaf-script-ms'), atLoad.loafScriptMs, 'ms')
  record(scenario, p('load-dom-nodes'), atLoad.domNodes)
  // What the scroll pass added.
  record(scenario, p('scroll-steps'), scroll?.steps ?? null)
  record(scenario, p('scroll-capped'), scroll === undefined ? null : scroll.capped ? 1 : 0)
  record(scenario, p('scroll-timed-out'), scrollTimedOut)
  record(scenario, p('scroll-ms'), scrollMs, 'ms')
  record(scenario, p('scroll-api-requests'), scrolled.api)
  record(scenario, p('scroll-records-reads'), scrolled.records)
  record(scenario, p('scroll-api-sql-statements'), scrolled.sql)
  record(scenario, p('scroll-api-rows-read'), scrolled.rows)
  record(scenario, p('scroll-api-response-bytes'), scrolled.bytes, 'bytes')
  record(scenario, p('scroll-readahead-requests'), scrolled.readAhead)
  record(scenario, p('scroll-readahead-rows-read'), scrolled.readAheadRows)
  record(scenario, p('scroll-long-task-ms'), atEnd.longTaskMs - atLoad.longTaskMs, 'ms')
  record(scenario, p('scroll-dom-nodes'), atEnd.domNodes)
  return status
}

/** Measure a page twice (cold, then warm), each from a quiet server; a failure is recorded, never thrown. */
export const measureHeavyPage = async (
  page: Page,
  path: string,
  scenario: string,
  record: PerfRecord
): Promise<void> => {
  for (const pass of ['cold', 'warm'] as const) {
    const status = await framed({ page, record, scenario, prefix: `${pass}-` }, async () => {
      try {
        return await measureHeavyLoad(page, { path, scenario }, pass, record)
      } catch (error) {
        record(scenario, `${pass}-error`, 1)
        console.log(`perf ${scenario} ${pass}: ${String(error).slice(0, 400)}`)
        return 0
      }
    })
    if (status !== 200) return
  }
}

/**
 * Ping the health route once a second while `inFlight` runs: the slowest ping
 * says whether the server answered anything else meanwhile (a free server: a
 * few ms; a server held by the call: about the call's own time).
 */
const probeWhileInFlight = async (
  page: Page,
  inFlight: Promise<unknown>
): Promise<{ readonly max: number; readonly probes: number }> => {
  let done = false
  void inFlight.then(
    () => {
      done = true
    },
    () => {
      done = true
    }
  )
  let max = 0
  let probes = 0
  while (!done) {
    await Promise.race([sleep(1000), inFlight.catch(() => undefined)])
    if (done) break
    const took = await healthProbe(page)
    probes += 1
    max = Math.max(max, took ?? LOAD_TIMEOUT_MS)
  }
  return { max: Math.round(max), probes }
}

/**
 * One API call, timed, with its statements, rows and bytes. Given the `page`,
 * it also starts from a quiet server, records the server's own handler and
 * database time, and whether the server answered a health read while the call
 * was in flight.
 */
export const measureApiCall = async (
  scenario: string,
  call: () => Promise<APIResponse>,
  record: PerfRecord,
  options: { readonly suffix?: string; readonly page?: Page } = {}
): Promise<APIResponse | undefined> => {
  const { suffix = '', page } = options
  const body = async (): Promise<APIResponse | undefined> => {
    const started = performance.now()
    const inFlight = call()
    const probe = page === undefined ? undefined : probeWhileInFlight(page, inFlight)
    try {
      const response = await inFlight
      const elapsed = Math.round(performance.now() - started)
      const bytes = await response.body().catch(() => Buffer.alloc(0))
      record(scenario, `status${suffix}`, response.status())
      record(scenario, `wall${suffix}`, elapsed, 'ms')
      record(scenario, `sql-statements${suffix}`, headerNumber(response, 'x-sovrium-db-queries'))
      record(scenario, `rows-read${suffix}`, headerNumber(response, 'x-sovrium-db-rows'))
      record(scenario, `response-bytes${suffix}`, bytes.length, 'bytes')
      if (response.status() >= 400) {
        const excerpt = bytes.toString('utf8').replace(/\s+/g, ' ').slice(0, 300)
        console.log(`perf ${scenario}${suffix}: status ${response.status()}: ${excerpt}`)
      }
      return response
    } catch (error) {
      record(scenario, `${isTimeout(error) ? 'timed-out' : 'error'}${suffix}`, 1)
      record(scenario, `wall${suffix}`, Math.round(performance.now() - started), 'ms')
      console.log(`perf ${scenario}${suffix}: ${String(error).slice(0, 400)}`)
      return undefined
    } finally {
      if (probe !== undefined) {
        const { max, probes } = await probe
        record(scenario, `health-during-probes${suffix}`, probes)
        if (probes > 0) record(scenario, `health-during-max-ms${suffix}`, max, 'ms')
      }
    }
  }
  if (page === undefined) return body()
  return framed({ page, record, scenario, suffix }, body)
}

/** Load `path` and wait until its network has been quiet, for a read of what it drew. */
export const gotoSettled = async (page: Page, path: string): Promise<void> => {
  const log = startNetworkLog(page)
  await page.goto(path, { waitUntil: 'load', timeout: LOAD_TIMEOUT_MS })
  await waitForQuiet(page, log, 0, LOAD_TIMEOUT_MS).catch(() => undefined)
  await scrollThrough(page, log, LOAD_TIMEOUT_MS).catch(() => undefined)
  log.stop()
}
