/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a performance-check spec writes what it measured, and what it is
 * told about the run.
 *
 * The specs are driven by `bun run perf:check` (`scripts/harness/perf-check/`),
 * which sets the variables below and reads the rows back. A spec run on its
 * own still works: without an output file the rows go to the test's
 * attachments and to stdout.
 */

import { appendFileSync } from 'node:fs'
import { perfMachine, type PerfMachine } from '../fixtures/reference-machine'
import type { TestInfo } from '@playwright/test'

/** The JSON-lines file the rows are appended to. */
export const PERF_OUT_ENV = 'SOVRIUM_PERF_OUT'

/**
 * The JSON-lines file the request lists are appended to: one line per measured
 * interaction, naming every request its counts counted. Read by no verdict;
 * `bun run perf:check` prints the list of a row that came out over its ceiling.
 */
export const PERF_REQUESTS_ENV = 'SOVRIUM_PERF_REQUESTS'

/** `counts` or `timed`. */
export const PERF_MODE_ENV = 'SOVRIUM_PERF_MODE'

/** Comma-separated engines: `sqlite`, `postgres`. */
export const PERF_DIALECTS_ENV = 'SOVRIUM_PERF_DIALECTS'

export type PerfMode = 'counts' | 'timed'
export type PerfDialect = 'sqlite' | 'postgres'

export const perfMode = (): PerfMode =>
  process.env[PERF_MODE_ENV] === 'timed' ? 'timed' : 'counts'

export const perfDialects = (): readonly PerfDialect[] => {
  const raw = process.env[PERF_DIALECTS_ENV] ?? 'sqlite'
  const dialects = raw
    .split(',')
    .map((value) => value.trim())
    .filter((value): value is PerfDialect => value === 'sqlite' || value === 'postgres')
  return dialects.length > 0 ? dialects : ['sqlite']
}

/** Whether the spawned servers run the compiled binary (the only basis for a reported number). */
export const perfRuntime = (): 'binary' | 'source' =>
  (process.env['SOVRIUM_E2E_BINARY'] ?? '').trim() === '' ? 'source' : 'binary'

/**
 * One measured value. `null` records that the state measured was never reached;
 * `null` with the unit `n/a` records that the server under test does not write
 * the series it is read from (a build without that gauge): unknown, never 0.
 */
export interface PerfRow {
  readonly shape: string
  readonly scenario: string
  readonly dialect: PerfDialect
  readonly mode: PerfMode
  readonly runtime: 'binary' | 'source'
  /** `host`, or `reference-2vcpu-4gb` when the servers and PostgreSQL ran confined (DEC-1791). */
  readonly machine: PerfMachine
  readonly metric: string
  readonly value: number | null
  readonly unit: 'count' | 'bytes' | 'ms' | 'per-100' | 'n/a'
}

/** What a request list needs of a network log (`NetworkLog`, `_perf-measure.ts`). */
export interface RequestList {
  readonly startedAt: number
  readonly entries: readonly {
    readonly method: string
    readonly url: string
    readonly kind: string
    readonly resourceType: string
    readonly prefetch: boolean
    readonly startedAt: number
    readonly endedAt: number | undefined
    readonly seq: number
    readonly answeredSeq: number | undefined
    readonly status: number | undefined
    readonly dbQueries: number | undefined
    /** Rows the database returned for it, when the server said (`X-Sovrium-Db-Rows`). */
    readonly dbRows?: number | undefined
    /** Which stretch of a load sent it (`load`, `scroll`), when the scenario splits them. */
    readonly phase?: string | undefined
  }[]
  readonly sockets: readonly {
    readonly url: string
    readonly openedAt: number
    readonly seq: number
  }[]
}

/** Records one value; `requests` writes down the requests a scenario's counts counted. */
export type PerfRecord = ((
  scenario: string,
  metric: string,
  value: number | null,
  unit?: PerfRow['unit']
) => void) & {
  readonly requests: (scenario: string, log: RequestList, notes?: RequestNotes) => void
}

/** What a scenario read off the page beside its requests (a revisit's `data-revisit` mark). */
export type RequestNotes = Readonly<{ [name: string]: string | null }>

/** A page partial or a document is listed; a script, a stylesheet, a picture or a font is not. */
const LISTED_ASSET = /^(fetch|xhr|document)$/

/**
 * A request's path with its ids replaced (`/api/tables/projects/records/:id`),
 * so the requests of one kind group together across rows and runs.
 */
export const routeOf = (url: string): string =>
  url
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/\?.*$/, '')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}(?=\/|$)/gi, '/:id')

/**
 * The line of one scenario's request list: every request that is not a static
 * file (an `asset` the page fetched itself, a page partial, is kept: no count
 * counts it, and it is what a revisit reads again), in the order the browser
 * reported it, with its times from the start of the log, the connections the
 * page opened meanwhile, and the scenario's `notes`.
 */
export const requestListLine = (
  row: Pick<PerfRow, 'shape' | 'scenario' | 'dialect'>,
  log: RequestList,
  notes: RequestNotes = {}
): string =>
  JSON.stringify({
    ...row,
    notes,
    requests: log.entries
      .filter((entry) => entry.kind !== 'asset' || LISTED_ASSET.test(entry.resourceType))
      .map((entry) => ({
        seq: entry.seq,
        answeredSeq: entry.answeredSeq,
        startMs: entry.startedAt - log.startedAt,
        endMs: entry.endedAt === undefined ? undefined : entry.endedAt - log.startedAt,
        method: entry.method,
        url: entry.url.replace(/^https?:\/\/[^/]+/, ''),
        route: routeOf(entry.url),
        kind: entry.kind === 'asset' ? 'page, uncounted' : entry.kind,
        ...(entry.prefetch ? { prefetch: true } : {}),
        ...(entry.phase === undefined ? {} : { phase: entry.phase }),
        status: entry.status,
        sql: entry.dbQueries,
        ...(entry.dbRows === undefined ? {} : { rows: entry.dbRows }),
        durationMs: entry.endedAt === undefined ? undefined : entry.endedAt - entry.startedAt,
      })),
    sockets: log.sockets.map((socket) => ({
      seq: socket.seq,
      atMs: socket.openedAt - log.startedAt,
      url: socket.url.replace(/^wss?:\/\/[^/]+/, ''),
    })),
  })

/** A recorder bound to one shape, engine and mode. */
export const perfRecorder = (
  testInfo: TestInfo,
  shape: string,
  dialect: PerfDialect
): PerfRecord => {
  const out = process.env[PERF_OUT_ENV]
  const requestsOut = (process.env[PERF_REQUESTS_ENV] ?? '').trim()
  const requests = (scenario: string, log: RequestList, notes?: RequestNotes): void => {
    if (requestsOut === '') return
    appendFileSync(requestsOut, `${requestListLine({ shape, scenario, dialect }, log, notes)}\n`)
  }
  const record = (
    scenario: string,
    metric: string,
    value: number | null,
    unit: PerfRow['unit'] = 'count'
  ): void => {
    const row: PerfRow = {
      shape,
      scenario,
      dialect,
      mode: perfMode(),
      runtime: perfRuntime(),
      machine: perfMachine(),
      metric,
      value,
      unit,
    }
    const line = JSON.stringify(row)
    if (out !== undefined && out !== '') {
      appendFileSync(out, `${line}\n`)
    } else {
      console.log(`perf ${line}`)
    }
    void testInfo.attach(`${scenario}:${metric}`, { body: line, contentType: 'application/json' })
  }
  return Object.assign(record, { requests })
}
