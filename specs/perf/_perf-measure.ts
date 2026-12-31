/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The instruments of the performance check: what the browser sent, what the
 * server answered, and when.
 *
 * Every count here is read off the wire the browser actually used, never off
 * the engine's own idea of what it does. The definitions are stated once,
 * here, because a count is only comparable to another count measured the same
 * way:
 *
 * - **After load** means after the `load` event, after the page has been
 *   scrolled through to its end (so every lazily mounted island has mounted,
 *   and every element reacting to coming into view has seen a rendered frame)
 *   and after the network has been quiet for {@link QUIET_MS}. Counting only to
 *   `load` would count WHEN requests leave as much as how many.
 * - **A planned key refetched** is a browser read of a table the server already drew
 *   data for in the document (an island whose props carry drawn content bound to that
 *   table). It is data read twice, approximated at table granularity: one table drawn
 *   and read again counts every browser read of it. A read ahead (a grid's next page,
 *   read once its pager is in view) is not one: the server never drew that page.
 * - **A read ahead** is a request marked `X-Sovrium-Prefetch: 1`. A page
 *   load counts it in its own row, apart from the page's own data cost.
 * - **SQL statements** come from the `X-Sovrium-Db-Queries` header, which the
 *   server sends only when started with `SOVRIUM_DB_QUERY_HEADER=on` (default
 *   off for anti-enumeration; the check turns it on for its own servers).
 * - **Document loads** are main-frame navigation requests: a full page load after an
 *   interaction, the cost in-page navigation avoids.
 */

import { appendFileSync } from 'node:fs'
import type { Page, Request, Response } from '@playwright/test'

/**
 * `SOVRIUM_PERF_TRACE=<file>` names what a count counted: each page load
 * appends one JSON line to that file with every request the document sent
 * (full URL, table, read-ahead mark, SQL) and every island host with the
 * tables it carries and whether the server drew it. Off by default, and read
 * by no verdict: it exists so a count that moves can be named, request by
 * request, before anyone budgets it.
 */
export const PERF_TRACE_ENV = 'SOVRIUM_PERF_TRACE'

/** Append one trace line, when the trace is on. */
export const traceLine = (line: object): void => {
  const file = (process.env[PERF_TRACE_ENV] ?? '').trim()
  if (file !== '') appendFileSync(file, `${JSON.stringify(line)}\n`)
}

/** How long the network must stay idle before a page counts as settled. */
export const QUIET_MS = 500

/** The longest a page may take to settle before the measurement fails. */
export const SETTLE_LIMIT_MS = 30_000

/** What a request was for, as the report groups it. */
export type RequestKind =
  'document' | 'records' | 'aggregate' | 'automation' | 'api-read' | 'api-write' | 'asset'

export interface RequestEntry {
  readonly method: string
  readonly path: string
  /** The full URL, query included: what {@link traceLine} writes to name a request. */
  readonly url: string
  readonly kind: RequestKind
  /**
   * How the browser sent it (`fetch`, `xhr`, `document`, `script`…): what
   * tells a page partial the navigation fetched from a static file, both of
   * kind `asset`. Read by a request list, by no count.
   */
  readonly resourceType: string
  readonly table: string | undefined
  readonly startedAt: number
  /**
   * Sent ahead of the reader asking (`X-Sovrium-Prefetch: 1`): a link's partial
   * or a grid's next page read once its pager is in view.
   */
  readonly prefetch: boolean
  endedAt: number | undefined
  /**
   * Position of this request's start among the log's events (requests started
   * and responses received), in the order the browser reported them.
   */
  readonly seq: number
  /**
   * Position of its response headers among the same events, stamped when they
   * arrive. `endedAt` is stamped later, after an await in Node, so a request
   * the page starts one turn after a small answer can carry an earlier
   * `startedAt` than the answer's `endedAt`; compare `seq` with `answeredSeq`
   * to order a request after an answer.
   */
  answeredSeq: number | undefined
  dbQueries: number | undefined
  /** Rows the database returned for it (`X-Sovrium-Db-Rows`), read by the load shapes only. */
  dbRows: number | undefined
  status: number | undefined
}

const TABLE_READ = /^\/api\/tables\/([^/]+)\/(records|aggregate)(?:\/|$)/

/** The kind of a request, from its method and path. */
export const kindOf = (request: Request): RequestKind => {
  if (request.isNavigationRequest() && request.frame() === request.frame().page().mainFrame()) {
    return 'document'
  }
  const path = new URL(request.url()).pathname
  if (!path.startsWith('/api/')) return 'asset'
  const method = request.method()
  if (path.startsWith('/api/automations/')) return 'automation'
  if (method !== 'GET' && method !== 'HEAD') return 'api-write'
  const table = TABLE_READ.exec(path)
  if (table?.[2] === 'records') return 'records'
  if (table?.[2] === 'aggregate') return 'aggregate'
  return 'api-read'
}

/** A connection the page opened while a log was running (the page connection among them). */
export interface SocketEntry {
  readonly url: string
  readonly openedAt: number
  /** Its position among the log's events, as {@link RequestEntry.seq}. */
  readonly seq: number
}

/** A live log of every request a page sends, with its answer once it arrives. */
export interface NetworkLog {
  readonly entries: readonly RequestEntry[]
  /** When the log started: the zero of a request list. */
  readonly startedAt: number
  /**
   * The connections opened since: counted by nothing, kept so a request list
   * can say whether a read followed a connection opening.
   */
  readonly sockets: readonly SocketEntry[]
  /** API requests sent and not yet answered. */
  readonly inFlight: () => number
  /** The time of the last request start or end, for the quiet window. */
  readonly lastActivity: () => number
  /** Forget everything logged so far. */
  readonly reset: () => void
  readonly stop: () => void
}

export const startNetworkLog = (page: Page): NetworkLog => {
  let entries: RequestEntry[] = []
  let sockets: SocketEntry[] = []
  const byRequest = new Map<Request, RequestEntry>()
  const startedAt = Date.now()
  let last = startedAt
  let events = 0
  const nextEvent = (): number => {
    events += 1
    return events
  }
  const onRequest = (request: Request): void => {
    const url = new URL(request.url())
    const entry: RequestEntry = {
      method: request.method(),
      path: url.pathname,
      url: request.url(),
      kind: kindOf(request),
      resourceType: request.resourceType(),
      table: TABLE_READ.exec(url.pathname)?.[1],
      startedAt: Date.now(),
      prefetch: request.headers()['x-sovrium-prefetch'] === '1',
      endedAt: undefined,
      seq: nextEvent(),
      answeredSeq: undefined,
      dbQueries: undefined,
      dbRows: undefined,
      status: undefined,
    }
    last = entry.startedAt
    entries.push(entry)
    byRequest.set(request, entry)
  }
  const settle = (request: Request, response: Response | undefined): void => {
    const entry = byRequest.get(request)
    if (entry === undefined) return
    entry.endedAt = Date.now()
    last = entry.endedAt
    if (response !== undefined) {
      entry.status = response.status()
      const raw = response.headers()['x-sovrium-db-queries']
      entry.dbQueries = raw === undefined ? undefined : Number(raw)
      const rows = response.headers()['x-sovrium-db-rows']
      entry.dbRows = rows === undefined ? undefined : Number(rows)
    }
  }
  const onFinished = (request: Request): void => {
    void request.response().then(
      (response) => settle(request, response ?? undefined),
      () => settle(request, undefined)
    )
  }
  const onResponse = (response: Response): void => {
    const entry = byRequest.get(response.request())
    if (entry !== undefined) entry.answeredSeq = nextEvent()
  }
  const onFailed = (request: Request): void => settle(request, undefined)
  const onSocket = (socket: { url(): string }): void => {
    sockets.push({ url: socket.url(), openedAt: Date.now(), seq: nextEvent() })
  }
  page.on('websocket', onSocket)
  page.on('request', onRequest)
  page.on('response', onResponse)
  page.on('requestfinished', onFinished)
  page.on('requestfailed', onFailed)
  return {
    get entries() {
      return entries
    },
    startedAt,
    get sockets() {
      return sockets
    },
    inFlight: () =>
      entries.filter((entry) => entry.kind !== 'asset' && entry.endedAt === undefined).length,
    lastActivity: () => last,
    reset: () => {
      entries = []
      sockets = []
      byRequest.clear()
      last = Date.now()
    },
    stop: () => {
      page.off('websocket', onSocket)
      page.off('request', onRequest)
      page.off('response', onResponse)
      page.off('requestfinished', onFinished)
      page.off('requestfailed', onFailed)
    },
  }
}

/**
 * Wait until no API request is in flight and none has started for
 * {@link QUIET_MS}. `since` starts the quiet window no earlier than that time:
 * a page action that sends nothing itself (a scroll) counts as activity, so a
 * page already quiet before it is not judged settled on the first check.
 */
export const waitForQuiet = async (
  page: Page,
  log: NetworkLog,
  since: number = 0,
  limitMs: number = SETTLE_LIMIT_MS
): Promise<void> => {
  const deadline = Date.now() + limitMs
  while (Date.now() < deadline) {
    const quietFrom = Math.max(log.lastActivity(), since)
    if (log.inFlight() === 0 && Date.now() - quietFrom >= QUIET_MS) return
    await page.waitForTimeout(50)
  }
  throw new Error(
    `the page did not settle within ${limitMs} ms: ${log.inFlight()} request(s) in flight`
  )
}

/**
 * Two animation frames: the first frame after a scroll is rendered, and the
 * intersection observers it schedules have run, by the time the second begins.
 */
const twoFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )

/**
 * Hold the position a scroll just reached until the browser has rendered it
 * and the network has then been quiet for {@link QUIET_MS}, counted from now:
 * everything an element sends on coming into view has been sent.
 */
export const settleAfterScroll = async (
  page: Page,
  log: NetworkLog,
  limitMs: number = SETTLE_LIMIT_MS
): Promise<void> => {
  const scrolledAt = Date.now()
  await twoFrames(page)
  await waitForQuiet(page, log, scrolledAt, limitMs)
}

/** How many screens {@link scrollThrough} moves at most before it stops. */
export const SCROLL_STEP_CAP = 40

/** What one scroll pass did: the screens it moved, and whether it stopped at the cap. */
export interface ScrollPass {
  readonly steps: number
  /** The page still had more below when the pass stopped: what it counted is bounded by the cap. */
  readonly capped: boolean
}

/**
 * Scroll the page to its end one screen at a time, then back to the top, so an
 * interaction starts where a reader starts. Each position is held until the
 * browser has rendered it (two animation frames) and the network has then
 * been quiet for {@link QUIET_MS}, counted from the scroll itself. So every
 * island mounted on visibility has mounted at each position, and everything
 * an element sends when it comes into view (a grid reading its next page once
 * its pager is in view) has been sent, at every position, on every run.
 *
 * Without the frames a whole scroll down and back can take a few ms on a page already
 * quiet for {@link QUIET_MS}: whether Chromium rendered a frame while an element was in
 * view, and so whether it reacted, would be chance, and a reaction it missed could fire
 * during the next navigation instead.
 */
export const scrollThrough = async (
  page: Page,
  log: NetworkLog,
  limitMs: number = SETTLE_LIMIT_MS
): Promise<ScrollPass> => {
  let steps = 0
  let reachedEnd = false
  for (let step = 0; step < SCROLL_STEP_CAP; step++) {
    const done = await page.evaluate(() => {
      const before = window.scrollY
      window.scrollBy(0, window.innerHeight)
      return window.scrollY === before
    })
    await settleAfterScroll(page, log, limitMs)
    if (done) {
      reachedEnd = true
      break
    }
    steps += 1
  }
  await page.evaluate(() => window.scrollTo(0, 0))
  await settleAfterScroll(page, log, limitMs)
  return { steps, capped: !reachedEnd }
}

/** What one served HTML document carries, read from its decoded text. */
export interface DocumentFacts {
  readonly htmlBytes: number
  readonly islands: number
  readonly islandPropsBytes: number
  readonly modulepreloads: number
  /** Island hosts the server drew data into. */
  readonly drawnIslands: number
  /** Tables an island's props carry server-drawn content for. */
  readonly drawnTables: ReadonlySet<string>
  /** Every island host: its island, whether it was drawn, the tables its props name. */
  readonly hosts: readonly {
    readonly island: string
    readonly drawn: boolean
    readonly tables: readonly string[]
  }[]
}

const decodeAttribute = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/**
 * An island host the server drew data into: the host is marked
 * `data-island-drawn`, or its props carry the drawn answer (`_drawn` on the
 * way to the renderer, `drawn` once printed).
 */
const isDrawnHost = (tag: string, json: string): boolean =>
  tag.includes('data-island-drawn') || json.includes('"_drawn"') || json.includes('"drawn":')

export const documentFacts = (html: string): DocumentFacts => {
  // Every opening tag carrying island props. Attribute values are
  // entity-encoded, so a raw `>` never appears inside one.
  const hosts = [...html.matchAll(/<[a-zA-Z][^>]*?data-island-props="([^"]*)"[^>]*>/g)].map(
    (match) => ({ tag: match[0], json: decodeAttribute(match[1] ?? '') })
  )
  const props = hosts.map((host) => host.json)
  const drawnTables = new Set<string>()
  for (const host of hosts) {
    if (!isDrawnHost(host.tag, host.json)) continue
    for (const table of host.json.matchAll(/"table":"([^"]+)"/g)) {
      if (table[1] !== undefined) drawnTables.add(table[1])
    }
  }
  return {
    htmlBytes: Buffer.byteLength(html, 'utf8'),
    islands: (html.match(/\sdata-island="/g) ?? []).length,
    islandPropsBytes: props.reduce((sum, json) => sum + Buffer.byteLength(json, 'utf8'), 0),
    modulepreloads: (html.match(/<link[^>]+rel="modulepreload"/g) ?? []).length,
    drawnIslands: hosts.filter((host) => isDrawnHost(host.tag, host.json)).length,
    drawnTables,
    hosts: hosts.map((host) => ({
      island: /\sdata-island="([^"]*)"/.exec(host.tag)?.[1] ?? '?',
      drawn: isDrawnHost(host.tag, host.json),
      tables: [...new Set([...host.json.matchAll(/"table":"([^"]+)"/g)].map((m) => m[1] ?? ''))],
    })),
  }
}

/** The counts of one stretch of requests, by kind. */
export interface RequestCounts {
  readonly api: number
  readonly records: number
  readonly aggregate: number
  readonly automation: number
  readonly apiRead: number
  readonly apiWrite: number
  readonly documents: number
  readonly sqlApiTotal: number
}

export const countRequests = (entries: readonly RequestEntry[]): RequestCounts => {
  const of = (kind: RequestKind) => entries.filter((entry) => entry.kind === kind).length
  const api = entries.filter((entry) => entry.kind !== 'asset' && entry.kind !== 'document')
  return {
    api: api.length,
    records: of('records'),
    aggregate: of('aggregate'),
    automation: of('automation'),
    apiRead: of('api-read'),
    apiWrite: of('api-write'),
    documents: of('document'),
    sqlApiTotal: api.reduce((sum, entry) => sum + (entry.dbQueries ?? 0), 0),
  }
}

/** Browser reads of a table whose content the server already drew. */
export const plannedKeysRefetched = (
  entries: readonly RequestEntry[],
  drawn: ReadonlySet<string>
): number =>
  entries.filter(
    (entry) =>
      (entry.kind === 'records' || entry.kind === 'aggregate') &&
      entry.table !== undefined &&
      drawn.has(entry.table)
  ).length

/** Time to first byte of the current document, from the Navigation Timing entry. */
export const documentTtfb = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    if (entry === undefined) return Number.NaN
    return entry.responseStart - entry.requestStart
  })

/** The `q`-quantile of a sample (nearest rank), or `null` for an empty one. */
export const quantile = (values: readonly number[], q: number): number | null => {
  const sorted = values.filter((value) => Number.isFinite(value)).toSorted((a, b) => a - b)
  if (sorted.length === 0) return null
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))
  return Math.round((sorted[rank] ?? 0) * 10) / 10
}

/**
 * How long until `ready` holds, or `null` when it did not within `limitMs`. `null` is a
 * measurement, not a failure: it records that the engine did not reach the state at
 * all.
 */
export const timeUntil = async (
  ready: () => Promise<boolean>,
  limitMs: number,
  pollMs = 25
): Promise<number | null> => {
  const start = performance.now()
  while (performance.now() - start < limitMs) {
    if (await ready()) return Math.round(performance.now() - start)
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  return null
}
