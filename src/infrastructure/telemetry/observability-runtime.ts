/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unified observability runtime.
 *
 * ONE `ManagedRuntime` carries the whole logging path: a custom stdout logger
 * (`[ISO] [LEVEL] msg`) teed with the OTLP log exporter. A single `Effect.log*` therefore
 * fans out to BOTH stdout and OTLP from one runtime.
 *
 * WHY THE RUNTIME IS PRE-BUILT: `ManagedRuntime` builds lazily and caches. A *cold*
 * `runSync` would try to build the async OTLP `Scope` layer synchronously and throw. So
 * the OTLP runtime is built once at boot (`await runtime.context()` in `initObsRuntime`);
 * every later `runSync(Effect.log…)` then runs only the synchronous log effect against
 * the already-resolved context. Before activation (and whenever OTLP is off), a
 * sync-buildable stdout-only runtime is used, so boot logs before telemetry activation
 * are stdout-only.
 *
 * The metrics reader is teed onto the SAME runtime: `OtlpMetrics.layer` spawns a
 * periodic poller fiber that snapshots the global `Metric` registry every
 * `exportInterval` and PUSHes the datapoints to `<endpoint>/v1/metrics`. Because
 * that poller is a background fiber, it must live in the PRE-BUILT full runtime
 * (`initObsRuntime` calls `await runtime.context()`) so its scope is actually
 * acquired at boot and released by `disposeObsRuntime` on shutdown.
 *
 * Binary-safety: OTLP is imported by subpath (`OtlpLogger`/`OtlpMetrics`/
 * `OtlpSerialization`) plus the bounded egress client, never an aggregate barrel such as
 * `effect/observability/index`, which breaks `bun build --compile`.
 *
 * The `effect/http/*` and `effect/observability/*` modules are tagged
 * `@stability unstable`, meaning the API may break in a minor; that is accepted for this
 * file only (ADR-026). `Metric` itself is stable and top-level — only the OTLP exporter
 * wiring is unstable-tier.
 */

import { Duration, Effect, Layer, Logger, References, ManagedRuntime, Tracer } from 'effect'
import * as HttpBody from 'effect/http/HttpBody'
import * as OtlpExporter from 'effect/observability/OtlpExporter'
import * as OtlpLogger from 'effect/observability/OtlpLogger'
import * as OtlpMetrics from 'effect/observability/OtlpMetrics'
import * as OtlpSerialization from 'effect/observability/OtlpSerialization'
import * as OtlpTracer from 'effect/observability/OtlpTracer'
import { isPlainObject } from '@/domain/kernel/config-parsing/plain-object'
import { redactBoundQueryValues } from '@/domain/kernel/sanitize/bound-value-redaction'
import { isDebugEnabled } from '@/infrastructure/process/env'
import { otlpHttpClient } from './otlp-http-client'
import { collectingTracer } from './span-collector'
import { stdoutLogger } from './stdout-log-sink'
import { getTelemetryConfig } from './telemetry-config'
import type { LogAttributes, TelemetryLogLevel } from './telemetry-sink'
import type {
  LogExportConfig as LogExport,
  MetricsExportConfig as MetricsExport,
  TracesConfig as Traces,
} from '@/domain/models/process-env/telemetry/telemetry'
import type { LogLevel } from 'effect'

/** Resolved OTLP resource identity (service name/version + deployment env). */
export interface LogResource {
  readonly serviceName: string
  readonly serviceVersion: string
  readonly environment: string
}

/**
 * The OTLP layers PROVIDE `Exporter.Flusher`, but `Layer` and `ManagedRuntime` are
 * CONTRAVARIANT in what they provide, so `Layer<Flusher>`
 * is assignable to `Layer<never>`. Nothing here consumes the Flusher — the
 * tees flush on scope release — so the narrower type stands.
 */
type ObsRuntime = ManagedRuntime.ManagedRuntime<never, never>

/** Resource identity, stamped by `activateTelemetry` before the first record. */
const state = new Map<'resource', LogResource>()
/** The pre-built stdout+OTLP runtime (undefined until `initObsRuntime`). */
const runtimes = new Map<'full' | 'bootstrap', ObsRuntime>()

/**
 * Map a severity to an Effect `LogLevel`.
 *
 * `LogLevel` is a plain string union whose literal is `'Warn'`, not `'Warning'`: a
 * `'Warning'` STRING is no member, yet would still satisfy a loosely-typed comparison
 * elsewhere.
 */
const toLogLevel = (level: TelemetryLogLevel): LogLevel.Severity => {
  switch (level) {
    case 'error':
      return 'Error'
    case 'warn':
      return 'Warn'
    case 'info':
      return 'Info'
    case 'debug':
      return 'Debug'
  }
}

/** The shared OTLP resource identity (service name/version + deployment env). */
const otlpResource = (): {
  readonly serviceName: string
  readonly serviceVersion: string
  readonly attributes: Record<string, string>
} => {
  const resource = state.get('resource')
  return {
    serviceName: resource?.serviceName ?? 'sovrium',
    serviceVersion: resource?.serviceVersion ?? '0.0.0',
    attributes: { 'deployment.environment': resource?.environment ?? 'development' },
  }
}

/**
 * Write UPPERCASE `severityText` on exported OTLP log records.
 *
 * `OtlpLogger` writes `severityText: options.logLevel`, and `LogLevel.Severity` is
 * title-case (`'Fatal' | 'Error' | 'Warn' | …`). An operator pipeline filters on
 * `severityText == "ERROR"` and stops matching WITHOUT erroring when the case differs, so
 * the text is exported in uppercase. `stdoutLogger` (`stdout-log-sink.ts`) calls
 * `.toUpperCase()` for the same reason: the two log sinks agree about the level of the
 * same event.
 *
 * `severityNumber` is left as the exporter writes it.
 *
 * `OtlpLogger.layer` exposes no record-transform hook, so the mapping happens at
 * the serialization seam below — the last point before the HTTP body is built.
 */
export const uppercaseSeverityText = (data: OtlpLogger.LogsData): OtlpLogger.LogsData => ({
  ...data,
  resourceLogs: data.resourceLogs.map((resourceLog) => ({
    ...resourceLog,
    scopeLogs: resourceLog.scopeLogs.map((scopeLog) => ({
      ...scopeLog,
      logRecords: scopeLog.logRecords?.map((record) =>
        typeof record.severityText === 'string'
          ? { ...record, severityText: record.severityText.toUpperCase() }
          : record
      ),
    })),
  })),
})

/**
 * Every string leaf of an export payload with query bound-value dumps redacted
 * (`redactBoundQueryValues`). Applied to logs AND traces: a log record's body is
 * the line itself, and a failed span records its error as an `exception` event
 * whose `exception.message` / `exception.stacktrace` are the error's own text —
 * so a failed write would otherwise export the row it tried to store. Metrics
 * carry only names and numbers.
 *
 * Walked generically rather than by field because the payload shapes are
 * upstream's: a field-by-field map would silently stop covering whatever a
 * later Effect release adds. Only arrays and PLAIN objects are rebuilt; any
 * other object (a typed array, a class instance) passes through untouched, so
 * the walk can never change how the payload serialises.
 */
export const redactExportPayload = <A>(value: A): A => {
  if (typeof value === 'string') return redactBoundQueryValues(value) as A
  if (Array.isArray(value)) return value.map(redactExportPayload) as A
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, redactExportPayload(entry)])
    ) as A
  }
  return value
}

/**
 * Drop-in replacement for `OtlpSerialization.layerJson` that applies
 * {@link uppercaseSeverityText} to logs, and {@link redactExportPayload} to logs
 * and traces. `metrics` mirrors upstream verbatim — it carries neither a
 * severity field nor free text.
 *
 * This mirrors a 3-line upstream layer rather than wrapping it, because
 * `layerJson` is a `Layer.succeed` with no service to delegate to. If upstream
 * changes the JSON body construction, this must follow — the coupling is the
 * price of the mapping, and it is confined to this one constant.
 */
const otlpSerializationJson = Layer.succeed(OtlpSerialization.OtlpSerialization, {
  traces: (spans) => HttpBody.jsonUnsafe(redactExportPayload(spans)),
  metrics: (metrics) => HttpBody.jsonUnsafe(metrics),
  logs: (logs) => HttpBody.jsonUnsafe(redactExportPayload(uppercaseSeverityText(logs))),
})

/**
 * Logs tee (0 or 1 layer). `OtlpLogger.layer` defaults to `mergeWithExisting: true`, so
 * it ADDS OTLP to the logger set rather than replacing it — `stdoutLogger` keeps writing
 * the console and OTLP exports the same record. Empty unless log export is armed.
 */
const logTee = (logExport: LogExport | undefined): readonly Layer.Layer<never>[] =>
  logExport === undefined
    ? []
    : [
        OtlpLogger.layer({
          url: logExport.endpoint,
          headers: logExport.headers,
          resource: otlpResource(),
        }).pipe(Layer.provide(otlpSerializationJson), Layer.provide(otlpHttpClient)),
      ]

/**
 * Metrics tee (0 or 1 layer): a periodic reader fiber that snapshots the global
 * `Metric` registry every `exportInterval` and PUSHes to `<endpoint>/v1/metrics`.
 * Empty unless metrics export is armed; its poll fiber lives in this (pre-built)
 * runtime's scope.
 */
const metricsTee = (metricsExport: MetricsExport | undefined): readonly Layer.Layer<never>[] =>
  metricsExport === undefined
    ? []
    : [
        OtlpMetrics.layer({
          url: metricsExport.endpoint,
          headers: metricsExport.headers,
          resource: otlpResource(),
          exportInterval: Duration.millis(metricsExport.exportIntervalMs),
        }).pipe(Layer.provide(otlpSerializationJson), Layer.provide(otlpHttpClient)),
      ]

/**
 * Traces tee (0 or 1 layer), gated on EITHER of two independent signals.
 *
 * 1. **A traces endpoint is armed.** The OTLP tracer is installed; its exporter
 *    fiber batches finished spans every `exportInterval`
 *    (`OTEL_BSP_SCHEDULE_DELAY`, default 5s) and PUSHes them to
 *    `<endpoint>/v1/traces`. The fiber lives in this (pre-built) runtime's scope
 *    so `Effect.withSpan` seams run against the OTLP tracer and the final batch
 *    flushes on `disposeObsRuntime`.
 * 2. **Sentry performance sampling is armed.** Spans then have somewhere to GO
 *    even with the OTLP pipeline disarmed — the Sentry transaction envelope.
 *
 * `collectingTracer` is what joins the two: it files every span it mints into
 * the current request's box (`request-trace-context.ts`) and otherwise behaves
 * exactly like the tracer it wraps. With traces armed it wraps the OTLP tracer,
 * so BOTH destinations see the same spans; with traces disarmed it wraps
 * nothing and mints native spans, reproducing the default tracer's behaviour
 * while still filling the box.
 *
 * That second branch is what gives a transaction its spans on a deployment that sets a
 * Sentry DSN and no OTLP endpoint: span collection must not depend on the OTLP pipeline
 * being armed.
 *
 * The armed-traces branch reproduces `OtlpTracer.layer` inline
 * (`flow(make, Layer.effect(Tracer.Tracer), Layer.provideMerge(layerFlusher))`)
 * rather than calling it, because the wrap has to happen BETWEEN `make` and
 * `Layer.effect` — there is no seam for it once the layer is built.
 *
 * Head-sampling (the ecoconception volume lever) is applied at the request edge
 * in `runRequestEffect` via `Effect.withTracerEnabled` — NOT here; the OtlpTracer
 * exports every span it is handed.
 */
const tracesTee = (
  traces: Traces | undefined,
  collectSpans: boolean
): readonly Layer.Layer<never>[] => {
  if (traces !== undefined) {
    // Always collecting, even with the Sentry gate off: `runRequestEffect` reads
    // `box.root` to decide whether to open a request root or chain under the
    // existing one, so a traces-only instance needs the collector too — without
    // it, a handler running several Effect programs fragments one request into
    // several disconnected traces. Outside a request box the collector is inert.
    return [
      Layer.effect(
        Tracer.Tracer,
        Effect.map(
          OtlpTracer.make({
            url: traces.endpoint,
            headers: traces.headers,
            resource: otlpResource(),
            ...(traces.scheduleDelayMs !== undefined
              ? { exportInterval: Duration.millis(traces.scheduleDelayMs) }
              : {}),
          }),
          (delegate) => collectingTracer(delegate)
        )
      ).pipe(
        Layer.provideMerge(OtlpExporter.layerFlusher),
        Layer.provide(otlpSerializationJson),
        Layer.provide(otlpHttpClient)
      ),
    ]
  }
  return collectSpans ? [Layer.succeed(Tracer.Tracer, collectingTracer())] : []
}

/** Build the observability layer. `withOtlp` adds the OTLP tees (async `Scope`). */
const buildLayer = (withOtlp: boolean): Layer.Layer<never> => {
  const minimumLevel: LogLevel.LogLevel = isDebugEnabled() ? 'Debug' : 'Info'
  // `Logger.layer([...])` replaces the WHOLE logger set, so `Logger.tracerLogger` — part
  // of the default set, and what turns log records into span events — has to be listed
  // explicitly or it is silently dropped. It matters here because this file also installs
  // `OtlpTracer`. The minimum level is a Context Reference
  // (`References.MinimumLogLevel`).
  const base = Layer.merge(
    Logger.layer([stdoutLogger, Logger.tracerLogger]),
    Layer.succeed(References.MinimumLogLevel, minimumLevel)
  )
  // `performance` arms this runtime too, even though it exports nothing over
  // OTLP: the span box the Sentry transaction reads is filled by the tracer the
  // traces tee installs, so a performance-only instance still needs that tee.
  const { logExport, metricsExport, traces, performance } = getTelemetryConfig()
  if (
    !withOtlp ||
    (logExport === undefined &&
      metricsExport === undefined &&
      traces === undefined &&
      performance === undefined)
  ) {
    return base
  }
  return Layer.mergeAll(
    base,
    ...logTee(logExport),
    ...metricsTee(metricsExport),
    ...tracesTee(traces, performance !== undefined)
  )
}

// `ObsRuntime` is a local alias for `ManagedRuntime.ManagedRuntime<never, never>`
// — an Effect-owned type. `functional/prefer-immutable-types` is exempted from
// Effect's own types by ANNOTATION TEXT (`eslint/effect-owned-types.ts`), and a
// local alias is exactly the case that lever cannot see. Disabling here rather
// than adding `^ObsRuntime$` to that list keeps the list describing types we do
// not own, instead of quietly accumulating names of ours.
/** The sync-buildable stdout-only runtime — always available (boot window / OTLP off). */
const bootstrapRuntime = (): ObsRuntime => {
  const existing = runtimes.get('bootstrap')
  if (existing !== undefined) return existing
  const runtime = ManagedRuntime.make(buildLayer(false))
  runtimes.set('bootstrap', runtime)
  return runtime
}

/** The active runtime: the pre-built stdout+OTLP one once ready, else bootstrap. */
const activeRuntime = (): ObsRuntime => runtimes.get('full') ?? bootstrapRuntime()

/** Provide the OTLP resource identity (called before `initObsRuntime`). */
export const setLogResource = (resource: LogResource): void => {
  state.set('resource', resource)
}

/**
 * Build AND pre-build the unified stdout+OTLP runtime so subsequent `runSync`
 * calls are safe (the async OTLP `Scope` is resolved exactly once, here). Called
 * from `activateTelemetry` when log export is enabled. No-op when OTLP is off
 * (the bootstrap stdout runtime already serves every line synchronously).
 */
export const initObsRuntime = async (): Promise<void> => {
  const { logExport, metricsExport, traces, performance } = getTelemetryConfig()
  if (
    logExport === undefined &&
    metricsExport === undefined &&
    traces === undefined &&
    performance === undefined
  )
    return
  const runtime = ManagedRuntime.make(buildLayer(true))
  // Pre-build: `context()` resolves and caches the runtime's context, so the async OTLP
  // Scope and its exporter fibers are acquired now and every later `runSync` takes the
  // synchronous cached path.
  await runtime.context()
  runtimes.set('full', runtime)
}

/**
 * The log record itself, as an Effect — the thing {@link emitLog} runs.
 *
 * Exported so a test can run the EXACT effect the sink runs, on its own runtime
 * with a capturing logger, rather than re-deriving an equivalent one. That is
 * the only way to assert the `parentSpan` behaviour below, because the real
 * runtime's loggers are stdout and the OTLP tee.
 *
 * `parentSpan` is what gives log↔trace correlation, and it has to be passed in
 * rather than inherited. Every call here runs on the OBSERVABILITY runtime,
 * which means a FRESH fiber: `OtlpLogger` stamps `traceId`/`spanId` from
 * `options.fiber.cache.span`, and a fresh fiber has none, so without this argument no log
 * line emitted from inside application code could carry a trace id — however deep inside
 * a span it was written.
 * `Effect.withParentSpan` puts the caller's span into this fiber's context,
 * where `fiber.cache.span` reads it.
 */
export const logRecordEffect = (
  level: TelemetryLogLevel,
  message: string,
  attributes?: LogAttributes,
  parentSpan?: Tracer.AnySpan
): Effect.Effect<void> => {
  // `logWithLevel` is CURRIED: `(level) => (...message) => Effect`.
  const record = Effect.logWithLevel(toLogLevel(level))(message)
  const annotated = attributes ? record.pipe(Effect.annotateLogs(attributes)) : record
  return parentSpan ? annotated.pipe(Effect.withParentSpan(parentSpan)) : annotated
}

/**
 * Emit one structured log line through the unified runtime: stdout (always) +
 * OTLP (once activated). Optional `attributes` become OTLP record attributes via
 * `Effect.annotateLogs`; they never touch stdout. `runSync` is safe because the
 * active runtime is either sync-buildable (bootstrap) or pre-built (full).
 *
 * `parentSpan` is supplied by the `Logger` SERVICE, which reads the ambient span
 * off its own fiber before crossing into this runtime. The plain-function
 * helpers (`logError` and friends) pass nothing, because there is no fiber to
 * read one from — which is the honest answer for a `catch` block in an async
 * helper, and why the argument is optional rather than required.
 */
export const emitLog = (
  level: TelemetryLogLevel,
  message: string,
  attributes?: LogAttributes,
  parentSpan?: Tracer.AnySpan
): void => {
  activeRuntime().runSync(logRecordEffect(level, message, attributes, parentSpan))
}

/**
 * Record an HTTP-server metric-update effect (a `Metric.update` composition from
 * `metrics.ts`) through the active runtime. `Metric.update` writes the process-
 * global registry synchronously, which the OTLP metrics poller (living in the
 * pre-built full runtime) snapshots each cycle — so this reaches the exporter
 * regardless of which runtime runs it. `runSync` is safe: the effect is purely
 * synchronous and the active runtime is either sync-buildable or pre-built.
 */
export const emitMetric = (effect: Effect.Effect<void>): void => {
  activeRuntime().runSync(effect)
}

/**
 * Run a request-scoped Effect on the active observability runtime, returning a
 * Promise (the entry point of `runRequestEffect`), interrupted when `signal` aborts.
 *
 * When traces (or logs/metrics) are armed the PRE-BUILT `full` runtime is active,
 * so the OTLP tracer is in scope for any `Effect.withSpan` seams AND logs emitted
 * inside those spans auto-correlate — `OtlpLogger` stamps the current span's
 * `traceId` onto each record. When telemetry is off the sync-buildable bootstrap
 * runtime runs it: `Effect.withSpan` resolves to the default no-op tracer, so
 * there is zero tracing overhead and nothing is exported.
 */
export const runRequest = <A, E>(effect: Effect.Effect<A, E>, signal?: AbortSignal): Promise<A> =>
  activeRuntime().runPromise(effect, signal === undefined ? undefined : { signal })

/** Flush + tear down the OTLP runtime on server shutdown. */
export const disposeObsRuntime = async (): Promise<void> => {
  const runtime = runtimes.get('full')
  if (runtime === undefined) return
  runtimes.delete('full')
  await runtime.dispose().catch(() => undefined)
}
