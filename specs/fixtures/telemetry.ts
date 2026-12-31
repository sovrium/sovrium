/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Telemetry E2E fixtures for the observability-export feature
 * (US-INFRASTRUCTURE-OBSERVABILITY-*, specs/cli/observability/).
 *
 * Two helpers:
 *
 * 1. `createTelemetryCollector()` — a Node `http.createServer` running IN the
 *    spec process on an ephemeral port. The spawned Bun CLI server POSTs its
 *    Sentry envelopes and OTLP log records to this collector (localhost HTTP
 *    crosses the Node↔Bun process boundary fine). It records every request and
 *    exposes envelope/OTLP-aware parsing helpers plus `waitForRequest`.
 *
 * 2. `startTelemetryServer()` — adapted from the `captureStartupOutput` spawn
 *    pattern in `specs/cli/server-logging/startup-output-banner.spec.ts`. Unlike
 *    that one-shot helper, it keeps the server ALIVE (returning its URL/port and
 *    the captured startup banner) so a spec can drive requests and poll the
 *    collector across the fire-and-forget / batched telemetry window, then
 *    `stop()` it.
 *
 * NOTE (parent-env leak trap): the spawned CLI inherits the spec runner's
 * `process.env`. If the developer/CI shell exports `SENTRY_DSN`,
 * `OTEL_EXPORTER_OTLP_ENDPOINT`, etc., they would leak into EVERY telemetry
 * server and silently arm signals a spec meant to keep off. `startTelemetryServer`
 * therefore establishes an explicit "all telemetry OFF" baseline (every gate var
 * set to `''`) and lets a spec's `env` override only the vars it is exercising.
 * The env model treats an empty string as unset (off), so `''` is the correct
 * "force off" value. Do not "simplify" the `TELEMETRY_OFF` baseline away.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
// Imported, not re-declared: the collector's filter and the probe's marker are
// two halves of one contract, and a duplicated literal would let them drift.
import { PROBE_MARKER_HEADER } from '@/infrastructure/telemetry/telemetry-probe'
import { sovriumArgv } from './spawn-sovrium'
import { TEST_ENCRYPTION_KEY } from './test-constants'
import type { AddressInfo } from 'node:net'

// ─── Collector ──────────────────────────────────────────────────────────────

/** A single request captured by the telemetry collector. */
export interface CollectedRequest {
  /** HTTP method, e.g. `POST`. */
  readonly method: string
  /** Pathname only (query stripped), e.g. `/api/1/envelope/` or `/v1/logs`. */
  readonly path: string
  /** Raw request-target as received (path + query). */
  readonly url: string
  /** Request headers, lower-cased keys (as Node delivers them). */
  readonly headers: Record<string, string>
  /** Raw request body as a UTF-8 string. */
  readonly body: string
}

/** One item of a parsed Sentry envelope (item header + JSON payload). */
export interface SentryEnvelopeItem {
  readonly itemHeader: Record<string, unknown>
  readonly payload: Record<string, unknown>
}

/** A parsed Sentry envelope: leading headers line + item pairs. */
export interface SentryEnvelope {
  readonly header: Record<string, unknown>
  readonly items: readonly SentryEnvelopeItem[]
}

/** A flattened OTLP-JSON logs payload. */
export interface OtlpLogsPayload {
  /** Merged resource attributes (key → string form) from the first resourceLogs. */
  readonly resourceAttributes: Record<string, string>
  /** All log records flattened across resourceLogs → scopeLogs → logRecords. */
  readonly records: readonly Record<string, unknown>[]
}

/**
 * One flattened OTLP-JSON metric datapoint. `attributes` is the label set the
 * metric was tagged with (e.g. `{ method, route, status }`), each collapsed to
 * its string form. Sum/gauge points carry `value`; histogram points carry
 * `count` (+ `sum` of observations) instead.
 */
export interface OtlpMetricDataPoint {
  /** The datapoint's label set (attribute key → string form). */
  readonly attributes: Record<string, string>
  /** Sum/gauge numeric value (`asInt`/`asDouble`). Absent on histogram points. */
  readonly value?: number
  /** Histogram observation count. Absent on sum/gauge points. */
  readonly count?: number
  /** Histogram sum of observations. Absent on sum/gauge points. */
  readonly sum?: number
}

/** One flattened OTLP-JSON metric (a named instrument + its datapoints). */
export interface OtlpMetric {
  /** Instrument name, e.g. `http.server.request.count`. */
  readonly name: string
  /** UCUM unit, e.g. `s`, `{request}` — empty when the instrument set none. */
  readonly unit: string
  /** Instrument shape as delivered in the OTLP body. */
  readonly kind: 'sum' | 'gauge' | 'histogram' | 'unknown'
  /** All datapoints for this instrument in the captured export. */
  readonly dataPoints: readonly OtlpMetricDataPoint[]
}

/** A flattened OTLP-JSON metrics payload. */
export interface OtlpMetricsPayload {
  /** Merged resource attributes (key → string form) from the first resourceMetrics. */
  readonly resourceAttributes: Record<string, string>
  /** All instruments flattened across resourceMetrics → scopeMetrics → metrics. */
  readonly metrics: readonly OtlpMetric[]
}

/**
 * One flattened OTLP-JSON span. `attributes` is the span's attribute set (e.g.
 * `{ method, route, 'request.id' }`), each collapsed to its string form. A ROOT
 * span (the per-request `http.server …` span) has an empty `parentSpanId`; a
 * CHILD span's `parentSpanId` equals its parent's `spanId`. `traceId` is the
 * 32-hex-char id shared by every span in one trace — and stamped onto any log
 * record emitted inside that span (the auto log↔trace correlation), so a span's
 * `traceId` can be compared for string equality against a `/v1/logs` record's
 * top-level `traceId` (both are the raw hex id under `OtlpSerialization.layerJson`).
 */
export interface OtlpSpan {
  /** Span name, e.g. `http.server GET /`. */
  readonly name: string
  /** 32-hex-char trace id, shared across a trace (and by correlated log records). */
  readonly traceId: string
  /** 16-hex-char span id, unique per span. */
  readonly spanId: string
  /** Parent span id — the empty string for a root span (no parent). */
  readonly parentSpanId: string
  /** The span's attribute set (attribute key → string form). */
  readonly attributes: Record<string, string>
}

/**
 * Whether `rootSpanId` lies on the chain of `parentSpanId` links above `span`.
 *
 * SEAM SPANS ARE NOT DIRECT CHILDREN OF THE REQUEST ROOT, and asserting that
 * they are pins an accident. Every application use-case opens its own span, so
 * the shape under one request is
 *
 *   `http.server <METHOD> <route>` → `<domain>.<use-case>` → `db.query`
 *                                                          / `automation.run`
 *                                                          / `ai.request`
 *
 * and a `toBe(root.spanId)` on the seam span breaks the moment a legitimate layer is
 * added between them — while the contract those specs state is TRANSITIVE ("chains
 * under the http.server request root"). Depth is an implementation detail; ancestry is
 * the promise. Use this for the seam span, and a direct `parentSpanId === root.spanId`
 * for the use-case span that is genuinely expected to sit immediately under the root.
 *
 * Bounded by the span count so a batch containing a parent cycle answers
 * `false` instead of hanging the worker. A span whose parent is absent from
 * `spans` answers `false` too: a chain that left the captured batch cannot be
 * shown to reach the root, and guessing otherwise would pass on partial
 * evidence.
 */
export const isDescendantOf = (
  span: OtlpSpan,
  rootSpanId: string,
  spans: readonly OtlpSpan[],
  hops = 0
): boolean => {
  if (span.parentSpanId === rootSpanId) return true
  if (span.parentSpanId === '' || hops >= spans.length) return false
  const parent = spans.find((candidate) => candidate.spanId === span.parentSpanId)
  return parent !== undefined && isDescendantOf(parent, rootSpanId, spans, hops + 1)
}

/** A flattened OTLP-JSON traces payload. */
export interface OtlpTracesPayload {
  /** Merged resource attributes (key → string form) from the first resourceSpans. */
  readonly resourceAttributes: Record<string, string>
  /** All spans flattened across resourceSpans → scopeSpans → spans. */
  readonly spans: readonly OtlpSpan[]
}

export interface TelemetryCollector {
  /** Base URL of the collector, e.g. `http://127.0.0.1:54321`. */
  readonly url: string
  /** Ephemeral port the collector is listening on. */
  readonly port: number
  /** Live list of every request received so far. */
  readonly requests: readonly CollectedRequest[]
  /**
   * A DSN string pointing at this collector, e.g.
   * `http://testkey@127.0.0.1:<port>/1`. Its derived ingest endpoint is
   * `POST /api/<projectId>/envelope/`.
   */
  dsn(projectId?: number, key?: string): string
  /** Parse a Sentry envelope (NDJSON) body into header + items. */
  parseEnvelope(body: string): SentryEnvelope
  /** Parse an OTLP-JSON logs body into merged resource attributes + flat records. */
  parseOtlpLogs(body: string): OtlpLogsPayload
  /**
   * Parse an OTLP-JSON metrics body (`resourceMetrics → scopeMetrics → metrics`)
   * into merged resource attributes + a flat list of instruments, each with its
   * label-collapsed datapoints. The accessor for received metric datapoints:
   * `parseOtlpMetrics(req.body).metrics.find((m) => m.name === '…').dataPoints`.
   */
  parseOtlpMetrics(body: string): OtlpMetricsPayload
  /**
   * Parse an OTLP-JSON traces body (`resourceSpans → scopeSpans → spans`) into
   * merged resource attributes + a flat list of spans, each with its
   * attribute-collapsed label set. The accessor for received spans:
   * `parseOtlpTraces(req.body).spans.find((s) => s.name.startsWith('http.server'))`.
   * The ROOT request span has an empty `parentSpanId`. Its immediate children
   * chain via `child.parentSpanId === root.spanId` — but a SEAM span
   * (`db.query`, `automation.run`, `ai.request`) sits under the use-case span
   * that opened it, so it is a DESCENDANT rather than a child: test it with
   * {@link isDescendantOf}, not with a direct-parent comparison.
   */
  parseOtlpTraces(body: string): OtlpTracesPayload
  /**
   * Resolve with the first captured request matching `predicate`, polling until
   * `timeoutMs` (default 5000) elapses. Rejects with a diagnostic listing the
   * paths seen so far.
   */
  waitForRequest(
    predicate: (req: CollectedRequest) => boolean,
    timeoutMs?: number
  ): Promise<CollectedRequest>
  /**
   * Answer `status` (instead of the default 200) for every subsequent request
   * whose pathname equals `path`.
   *
   * Exists because a 2xx from the collector is what makes the OTLP exporter treat a
   * batch as delivered — so a spec that only ever sees 200 can never observe what
   * Sovrium does when a real backend REFUSES the batch. GlitchTip 6.2 mounts no
   * `/v1/traces` route and answers **404**. `respondWith('/v1/traces', 404)` reproduces
   * exactly that backend, so a spec can assert what the operator is told.
   *
   * The request is still RECORDED before the override status is written, so
   * `requests` / `waitForRequest` see the refused batch like any other.
   */
  respondWith(path: string, status: number): void
  /** Clear the recorded requests (e.g. between regression steps). */
  reset(): void
  /** Stop the collector and release its port. */
  close(): Promise<void>
}

/**
 * Read a lower-cased header map from a Node IncomingMessage (dropping
 * multi-value arrays down to their joined string form).
 */
function readHeaders(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    out[key] = Array.isArray(value) ? value.join(', ') : value
  }
  return out
}

/**
 * Read an OTLP anyValue as a string. `stringValue` is returned as-is; the
 * scalar shapes are returned in their decimal / literal string form —
 * `intValue` (int64, which OTLP-JSON may encode as a string OR a number),
 * `doubleValue` and `boolValue` — so an integer span attribute such as
 * `db.query.count` reads as `'3'`, not `''`. Any other shape (arrays, kvlists,
 * bytes, absent) reads as `''`.
 */
function readOtlpString(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  const v = value as {
    stringValue?: unknown
    intValue?: unknown
    doubleValue?: unknown
    boolValue?: unknown
  }
  if ('stringValue' in v) {
    return typeof v.stringValue === 'string' ? v.stringValue : String(v.stringValue)
  }
  if (typeof v.intValue === 'string' || typeof v.intValue === 'number') return String(v.intValue)
  if (typeof v.doubleValue === 'number') return String(v.doubleValue)
  if (typeof v.boolValue === 'boolean') return String(v.boolValue)
  return ''
}

/** Collapse an OTLP attribute array into a flat `{ key: string }` label map (see `readOtlpString`). */
function readOtlpAttributes(
  attributes: ReadonlyArray<{ key?: string; value?: unknown }> | undefined
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const attr of attributes ?? []) {
    if (attr.key) out[attr.key] = readOtlpString(attr.value)
  }
  return out
}

/** Raw OTLP-JSON number datapoint (sum/gauge). int64 fields may arrive as strings. */
interface RawNumberPoint {
  readonly attributes?: ReadonlyArray<{ key?: string; value?: unknown }>
  readonly asInt?: number | string
  readonly asDouble?: number
}

/** Raw OTLP-JSON histogram datapoint. */
interface RawHistogramPoint {
  readonly attributes?: ReadonlyArray<{ key?: string; value?: unknown }>
  readonly count?: number | string
  readonly sum?: number
}

/** Raw OTLP-JSON metric (the subset of the instrument shapes these specs read). */
interface RawOtlpMetric {
  readonly name?: string
  readonly unit?: string
  readonly sum?: { dataPoints?: ReadonlyArray<RawNumberPoint> }
  readonly gauge?: { dataPoints?: ReadonlyArray<RawNumberPoint> }
  readonly histogram?: { dataPoints?: ReadonlyArray<RawHistogramPoint> }
}

/** Flatten a sum/gauge datapoint (int64 arrives as a JS number or numeric string). */
function readNumberPoint(point: RawNumberPoint): OtlpMetricDataPoint {
  const raw = point.asInt ?? point.asDouble
  return {
    attributes: readOtlpAttributes(point.attributes),
    value: raw === undefined ? undefined : Number(raw),
  }
}

/** Flatten a histogram datapoint (observation count + sum). */
function readHistogramPoint(point: RawHistogramPoint): OtlpMetricDataPoint {
  return {
    attributes: readOtlpAttributes(point.attributes),
    count: point.count === undefined ? undefined : Number(point.count),
    sum: point.sum,
  }
}

/** Normalize a raw OTLP metric into `{ name, unit, kind, dataPoints }`. */
function normalizeMetric(metric: RawOtlpMetric): OtlpMetric {
  const name = metric.name ?? ''
  const unit = metric.unit ?? ''
  if (metric.sum) {
    return {
      name,
      unit,
      kind: 'sum',
      dataPoints: (metric.sum.dataPoints ?? []).map(readNumberPoint),
    }
  }
  if (metric.gauge) {
    return {
      name,
      unit,
      kind: 'gauge',
      dataPoints: (metric.gauge.dataPoints ?? []).map(readNumberPoint),
    }
  }
  if (metric.histogram) {
    return {
      name,
      unit,
      kind: 'histogram',
      dataPoints: (metric.histogram.dataPoints ?? []).map(readHistogramPoint),
    }
  }
  return { name, unit, kind: 'unknown', dataPoints: [] }
}

/** Raw OTLP-JSON span (the subset these specs read). */
interface RawOtlpSpan {
  readonly name?: string
  readonly traceId?: string
  readonly spanId?: string
  readonly parentSpanId?: string
  readonly attributes?: ReadonlyArray<{ key?: string; value?: unknown }>
}

/** Flatten a raw OTLP span into `{ name, traceId, spanId, parentSpanId, attributes }`. */
function normalizeSpan(span: RawOtlpSpan): OtlpSpan {
  return {
    name: span.name ?? '',
    traceId: span.traceId ?? '',
    spanId: span.spanId ?? '',
    // A root span omits parentSpanId in the OTLP body; normalize the absence to ''.
    parentSpanId: span.parentSpanId ?? '',
    attributes: readOtlpAttributes(span.attributes),
  }
}

export async function createTelemetryCollector(): Promise<TelemetryCollector> {
  const requests: CollectedRequest[] = []
  /** Per-path response-status overrides installed by `respondWith`. */
  const statusOverrides = new Map<string, number>()

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const rawUrl = req.url ?? '/'
      const pathname = new URL(rawUrl, 'http://127.0.0.1').pathname
      const headers = readHeaders(req)
      // A boot-time reachability probe is not an export. `telemetry-probe.ts`
      // POSTs an empty batch to every armed OTLP endpoint once at startup and
      // marks it with this header; recording it would add a phantom request that
      // `waitForRequest` returns instead of the real one, and that every
      // counting assertion is off by. Answer it normally, remember nothing:
      // filtering HERE keeps `requests`, `waitForRequest` and every helper
      // reading one probe-free view.
      if (headers[PROBE_MARKER_HEADER] === undefined) {
        requests.push({
          method: req.method ?? 'GET',
          path: pathname,
          url: rawUrl,
          headers,
          body: Buffer.concat(chunks).toString('utf-8'),
        })
      }
      // A 200 lets the fire-and-forget reporter resolve cleanly (any 2xx = OK).
      // `respondWith` overrides this per path to emulate a backend that does
      // not mount the route (e.g. GlitchTip 6.2 answering 404 on /v1/traces).
      const status = statusOverrides.get(pathname) ?? 200
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end('{}')
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    dsn(projectId = 1, key = 'testkey') {
      return `http://${key}@127.0.0.1:${port}/${projectId}`
    },
    parseEnvelope(body: string): SentryEnvelope {
      const lines = body.split('\n').filter((line) => line.trim().length > 0)
      const header =
        lines.length > 0 ? (JSON.parse(lines[0] as string) as Record<string, unknown>) : {}
      const items: SentryEnvelopeItem[] = []
      for (let i = 1; i + 1 < lines.length + 1; i += 2) {
        const headerLine = lines[i]
        const payloadLine = lines[i + 1]
        if (headerLine === undefined) break
        items.push({
          itemHeader: JSON.parse(headerLine) as Record<string, unknown>,
          payload:
            payloadLine === undefined ? {} : (JSON.parse(payloadLine) as Record<string, unknown>),
        })
      }
      return { header, items }
    },
    parseOtlpLogs(body: string): OtlpLogsPayload {
      const parsed = JSON.parse(body) as {
        resourceLogs?: ReadonlyArray<{
          resource?: { attributes?: ReadonlyArray<{ key?: string; value?: unknown }> }
          scopeLogs?: ReadonlyArray<{ logRecords?: ReadonlyArray<Record<string, unknown>> }>
        }>
      }
      const resourceAttributes: Record<string, string> = {}
      const records: Record<string, unknown>[] = []
      for (const rl of parsed.resourceLogs ?? []) {
        for (const attr of rl.resource?.attributes ?? []) {
          if (attr.key) resourceAttributes[attr.key] = readOtlpString(attr.value)
        }
        for (const sl of rl.scopeLogs ?? []) {
          for (const record of sl.logRecords ?? []) records.push(record)
        }
      }
      return { resourceAttributes, records }
    },
    parseOtlpMetrics(body: string): OtlpMetricsPayload {
      const parsed = JSON.parse(body) as {
        resourceMetrics?: ReadonlyArray<{
          resource?: { attributes?: ReadonlyArray<{ key?: string; value?: unknown }> }
          scopeMetrics?: ReadonlyArray<{ metrics?: ReadonlyArray<RawOtlpMetric> }>
        }>
      }
      const resourceAttributes: Record<string, string> = {}
      const metrics: OtlpMetric[] = []
      for (const rm of parsed.resourceMetrics ?? []) {
        for (const attr of rm.resource?.attributes ?? []) {
          if (attr.key) resourceAttributes[attr.key] = readOtlpString(attr.value)
        }
        for (const sm of rm.scopeMetrics ?? []) {
          for (const metric of sm.metrics ?? []) metrics.push(normalizeMetric(metric))
        }
      }
      return { resourceAttributes, metrics }
    },
    parseOtlpTraces(body: string): OtlpTracesPayload {
      const parsed = JSON.parse(body) as {
        resourceSpans?: ReadonlyArray<{
          resource?: { attributes?: ReadonlyArray<{ key?: string; value?: unknown }> }
          scopeSpans?: ReadonlyArray<{ spans?: ReadonlyArray<RawOtlpSpan> }>
        }>
      }
      const resourceAttributes: Record<string, string> = {}
      const spans: OtlpSpan[] = []
      for (const rs of parsed.resourceSpans ?? []) {
        for (const attr of rs.resource?.attributes ?? []) {
          if (attr.key) resourceAttributes[attr.key] = readOtlpString(attr.value)
        }
        for (const ss of rs.scopeSpans ?? []) {
          for (const span of ss.spans ?? []) spans.push(normalizeSpan(span))
        }
      }
      return { resourceAttributes, spans }
    },
    async waitForRequest(
      predicate: (req: CollectedRequest) => boolean,
      timeoutMs = 5000
    ): Promise<CollectedRequest> {
      const deadline = Date.now() + timeoutMs
      for (;;) {
        const match = requests.find(predicate)
        if (match) return match
        if (Date.now() > deadline) {
          const seen = requests.map((r) => `${r.method} ${r.path}`).join(', ') || '(none)'
          throw new Error(
            `Telemetry collector: no request matched within ${timeoutMs}ms. Seen: ${seen}`
          )
        }
        await new Promise((r) => setTimeout(r, 25))
      }
    },
    respondWith(path: string, status: number) {
      statusOverrides.set(path, status)
    },
    reset() {
      requests.length = 0
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      })
    },
  }
}

// ─── Per-run database cost ──────────────────────────────────────────────────

/** One histogram datapoint reduced to what a cost assertion reads. */
export interface HistogramReading {
  /** Runs observed. */
  readonly count: number
  /** Sum of the per-run values. */
  readonly sum: number
  /** `sum / count`: the per-run average (0 when `count` is 0). */
  readonly avg: number
}

/** The three per-run database-cost histograms of one automation. */
export interface RunDbCost {
  readonly statements: HistogramReading | undefined
  readonly transactions: HistogramReading | undefined
  readonly catalogProbes: HistogramReading | undefined
}

const RUN_DB_COST_HISTOGRAMS = {
  statements: 'automation.run.db.statements',
  transactions: 'automation.run.db.transactions',
  catalogProbes: 'automation.run.db.catalog_probes',
} as const

/**
 * Read the per-run database cost of `automation` from the LATEST `/v1/metrics`
 * export the collector holds that carries its `automation.run.db.statements`
 * datapoint: the `automation.run.db.{statements,transactions,catalog_probes}`
 * histograms, each as `{ count, sum, avg }` for the datapoint labelled
 * `{automation}`, or `undefined` when that histogram or datapoint is absent
 * (all three `undefined` when no export carries the automation yet).
 *
 * The histograms are cumulative, so the latest export is the widest window.
 * It reads what has arrived and never waits: poll with
 * `collector.waitForRequest` first when the test needs a minimum run count.
 */
export const readRunDbCost = (collector: TelemetryCollector, automation: string): RunDbCost => {
  const pointOf = (metrics: readonly OtlpMetric[], name: string) =>
    metrics
      .find((metric) => metric.name === name)
      ?.dataPoints.find((point) => point.attributes['automation'] === automation)
  const latest = collector.requests
    .filter((request) => request.method === 'POST' && request.path === '/v1/metrics')
    .map((request) => collector.parseOtlpMetrics(request.body).metrics)
    .findLast((metrics) => pointOf(metrics, RUN_DB_COST_HISTOGRAMS.statements) !== undefined)
  const read = (name: string): HistogramReading | undefined => {
    const point = latest === undefined ? undefined : pointOf(latest, name)
    if (point?.count === undefined) return undefined
    const sum = point.sum ?? 0
    return { count: point.count, sum, avg: point.count === 0 ? 0 : sum / point.count }
  }
  return {
    statements: read(RUN_DB_COST_HISTOGRAMS.statements),
    transactions: read(RUN_DB_COST_HISTOGRAMS.transactions),
    catalogProbes: read(RUN_DB_COST_HISTOGRAMS.catalogProbes),
  }
}

// ─── Server spawner ─────────────────────────────────────────────────────────

/**
 * Every telemetry gate variable, forced OFF. A spec's `env` overrides only the
 * ones it exercises; the rest stay `''` so an exported shell var can never leak
 * a signal on. Empty string == unset == off in the env model.
 */
export const TELEMETRY_OFF: Readonly<Record<string, string>> = {
  SENTRY_DSN: '',
  SENTRY_ENVIRONMENT: '',
  SENTRY_TRACES_SAMPLE_RATE: '',
  OTEL_EXPORTER_OTLP_ENDPOINT: '',
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: '',
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '',
  OTEL_EXPORTER_OTLP_HEADERS: '',
  OTEL_SERVICE_NAME: '',
}

/** A live telemetry test server (kept running until `stop()`). */
export interface TelemetryServer {
  /** Server base URL, e.g. `http://localhost:52344`. */
  readonly url: string
  /** The bound ephemeral port. */
  readonly port: number
  /** Startup output captured up to the point the server became ready. */
  readonly startupOutput: string
  /** Everything captured on stdout+stderr so far (startup + runtime). */
  output(): string
  /** Kill the server and clean up its isolated lock/data dirs. */
  stop(): Promise<void>
}

/**
 * Spawn `sovrium start <config>` (source or binary, see `./spawn-sovrium`) with a controlled telemetry
 * env, wait for the `http://localhost:<port>` ready line, and return a live
 * handle. Adapted from `captureStartupOutput`
 * (specs/cli/server-logging/startup-output-banner.spec.ts) but keeps the process
 * alive so telemetry delivery can be observed against `createTelemetryCollector`.
 */
export async function startTelemetryServer(
  configPath: string,
  options?: { env?: Record<string, string> }
): Promise<TelemetryServer> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-tel-lock-'))
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-tel-data-'))

  const cli = sovriumArgv(['start', configPath])
  const child: ChildProcess = spawn(...cli, {
    env: {
      ...process.env,
      PORT: '0',
      AUTH_SECRET: 'test-secret-for-e2e-testing-32chars',
      SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
      SOVRIUM_LOCK_DIR: lockDir,
      SOVRIUM_DATA_DIR: dataDir,
      ...(process.env.TEST_PRECOMPILED_CSS_PATH && {
        SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH,
      }),
      ...TELEMETRY_OFF,
      ...options?.env,
    },
    stdio: 'pipe',
    cwd: dirname(configPath),
  })

  const chunks: string[] = []
  child.stdout?.on('data', (data: Buffer) => chunks.push(data.toString()))
  child.stderr?.on('data', (data: Buffer) => chunks.push(data.toString()))

  const cleanup = async (): Promise<void> => {
    await rm(lockDir, { recursive: true, force: true }).catch(() => {})
    await rm(dataDir, { recursive: true, force: true }).catch(() => {})
  }

  const stop = async (): Promise<void> => {
    child.kill()
    await cleanup()
  }

  return new Promise<TelemetryServer>((resolve, reject) => {
    let settled = false

    child.on('error', (error) => {
      if (settled) return
      settled = true
      cleanup().finally(() => reject(new Error(`Failed to start CLI: ${error.message}`)))
    })

    const interval = setInterval(() => {
      const output = chunks.join('')
      const portMatch = output.match(/http:\/\/localhost:(\d+)/)
      if (portMatch?.[1] && !settled) {
        settled = true
        clearInterval(interval)
        const port = Number(portMatch[1])
        resolve({
          url: `http://localhost:${port}`,
          port,
          startupOutput: output,
          output: () => chunks.join(''),
          stop,
        })
      }
    }, 100)

    setTimeout(() => {
      if (settled) return
      settled = true
      clearInterval(interval)
      child.kill()
      const output = chunks.join('')
      cleanup().finally(() =>
        reject(new Error(`Telemetry server did not start within 20s. Output:\n${output}`))
      )
    }, 20_000)
  })
}
