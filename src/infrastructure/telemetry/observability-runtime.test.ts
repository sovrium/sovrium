/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Effect, Layer, Logger, References } from 'effect'
import {
  logRecordEffect,
  redactExportPayload,
  uppercaseSeverityText,
} from './observability-runtime'
import { formatStdoutLogLine } from './stdout-log-sink'
import type { Tracer } from 'effect'
import type * as OtlpLogger from 'effect/observability/OtlpLogger'

/**
 * OTLP `severityText` casing.
 *
 * Effect's OtlpLogger writes the log level as its title-case name. Operator
 * pipelines filter on the upper-case text, so every exported record carries
 * `ERROR`, never `Error`.
 *
 * `tsc` cannot check this, both being `string`, and no drift gate covers the
 * wire format we POST to a collector. This test is the instrument.
 */

/** Minimal well-formed LogsData carrying one record per severity. */
const logsData = (...severities: readonly (string | undefined)[]): OtlpLogger.LogsData =>
  ({
    resourceLogs: [
      {
        resource: { attributes: [], droppedAttributesCount: 0 },
        scopeLogs: [
          {
            scope: { name: 'sovrium' },
            logRecords: severities.map((severityText, i) => ({
              timeUnixNano: `${i}`,
              observedTimeUnixNano: `${i}`,
              severityNumber: 17,
              ...(severityText === undefined ? {} : { severityText }),
              attributes: [],
              droppedAttributesCount: 0,
            })),
          },
        ],
      },
    ],
  }) as unknown as OtlpLogger.LogsData

const severityTextsOf = (data: OtlpLogger.LogsData): readonly (string | undefined)[] =>
  data.resourceLogs.flatMap((rl) =>
    rl.scopeLogs.flatMap((sl) => (sl.logRecords ?? []).map((r) => r.severityText))
  )

describe('uppercaseSeverityText', () => {
  test('maps title-case severities to UPPERCASE', () => {
    const out = uppercaseSeverityText(logsData('Error', 'Warn', 'Info', 'Debug', 'Fatal', 'Trace'))
    expect(severityTextsOf(out)).toEqual(['ERROR', 'WARN', 'INFO', 'DEBUG', 'FATAL', 'TRACE'])
  })

  test('is idempotent — already-uppercase input is unchanged', () => {
    const once = uppercaseSeverityText(logsData('ERROR'))
    const twice = uppercaseSeverityText(once)
    expect(severityTextsOf(twice)).toEqual(['ERROR'])
  })

  test('leaves a record without severityText alone', () => {
    const out = uppercaseSeverityText(logsData(undefined))
    expect(severityTextsOf(out)).toEqual([undefined])
  })

  test('preserves severityNumber', () => {
    const out = uppercaseSeverityText(logsData('Error'))
    const numbers = out.resourceLogs.flatMap((rl) =>
      rl.scopeLogs.flatMap((sl) => (sl.logRecords ?? []).map((r) => r.severityNumber))
    )
    expect(numbers).toEqual([17])
  })

  test('does not mutate its input', () => {
    const input = logsData('Error')
    const out = uppercaseSeverityText(input)
    expect(severityTextsOf(input)).toEqual(['Error'])
    expect(severityTextsOf(out)).toEqual(['ERROR'])
  })

  test('survives an empty scope with no logRecords', () => {
    const empty = {
      resourceLogs: [{ scopeLogs: [{ scope: { name: 's' } }] }],
    } as unknown as OtlpLogger.LogsData
    expect(() => uppercaseSeverityText(empty)).not.toThrow()
    expect(severityTextsOf(uppercaseSeverityText(empty))).toEqual([])
  })
})

/**
 * The two shapes of a structured log line
 * (`docs/architecture/patterns/terminal-language.md` T39, T41, T43).
 *
 * The E2E pair the CLI log journal specs boots a real server for each
 * branch, which is the only way to prove the GATE fires under the environment a
 * developer actually has. What that pair cannot cheaply cover is the byte-level
 * envelope across all four severities, so it is pinned here.
 *
 * `NODE_ENV` is set and restored around each case rather than injected, because
 * the gate deliberately reads the environment at call time: `isProduction()` is
 * `getNodeEnv() === 'production'`, and unset must read as development.
 */
/** The environment the whole worker started in, restored after every case. */
const AMBIENT_NODE_ENV = process.env['NODE_ENV']

const setNodeEnv = (value: string | undefined): void => {
  if (value === undefined) delete process.env['NODE_ENV']
  else process.env['NODE_ENV'] = value
}

/** Run `body` with `NODE_ENV` forced to `value`, returning its result. */
const withNodeEnv = <A>(value: string | undefined, body: () => A): A => {
  setNodeEnv(value)
  return body()
}

describe('formatStdoutLogLine', () => {
  const AT = new Date(2026, 8, 5, 13, 19, 4)

  afterEach(() => {
    setNodeEnv(AMBIENT_NODE_ENV)
  })

  test('production keeps [ISO] [LEVEL] message, byte for byte', () => {
    // The format journald and the OTLP tee parse. Every severity, because the
    // branch is per-label and a regression could reach one of them alone.
    const iso = AT.toISOString()
    withNodeEnv('production', () => {
      expect(formatStdoutLogLine('INFO', '[server] listening on http://localhost:5002', AT)).toBe(
        `[${iso}] [INFO] [server] listening on http://localhost:5002`
      )
      expect(formatStdoutLogLine('WARN', '[server] Port 5002 in use', AT)).toBe(
        `[${iso}] [WARN] [server] Port 5002 in use`
      )
      expect(formatStdoutLogLine('ERROR', '[server] GET /x → 500', AT)).toBe(
        `[${iso}] [ERROR] [server] GET /x → 500`
      )
      expect(formatStdoutLogLine('DEBUG', '[server] stopping...', AT)).toBe(
        `[${iso}] [DEBUG] [server] stopping...`
      )
    })
  })

  test('development renders the journal line, with no ISO date and no [LEVEL]', () => {
    withNodeEnv(undefined, () => {
      const line = formatStdoutLogLine('INFO', '[server] listening on http://localhost:5002', AT)
      expect(line).toBe('13:19:04 [server] listening on http://localhost:5002')
      expect(line).not.toContain('[INFO]')
      expect(line).not.toMatch(/\[\d{4}-\d{2}-\d{2}T/)
    })
  })

  test('development spells severity as the word, before the tag (T41)', () => {
    withNodeEnv(undefined, () => {
      expect(formatStdoutLogLine('WARN', '[server] Port 5002 in use', AT)).toBe(
        '13:19:04 Warning: [server] Port 5002 in use'
      )
      expect(formatStdoutLogLine('ERROR', '[server] GET /x → 500', AT)).toBe(
        '13:19:04 Error: [server] GET /x → 500'
      )
    })
  })

  test('development adds no severity word to debug or info', () => {
    withNodeEnv(undefined, () => {
      expect(formatStdoutLogLine('DEBUG', '[server] stopping...', AT)).toBe(
        '13:19:04 [server] stopping...'
      )
    })
  })

  test('an explicit NODE_ENV=development takes the journal branch too', () => {
    // The gate is `!isProduction()`, so BOTH unset and `development` are dev.
    withNodeEnv('development', () => {
      expect(formatStdoutLogLine('INFO', '[server] listening on http://x', AT)).toBe(
        '13:19:04 [server] listening on http://x'
      )
    })
  })

  test('never emits a trailing space, in either shape', () => {
    // The sink appends the newline; a trailing space would sit invisibly before
    // it and fail a CLI log journal spec from a place no reader would look.
    const offenders = ['production', undefined].flatMap((env) =>
      withNodeEnv(env, () =>
        ['DEBUG', 'INFO', 'WARN', 'ERROR']
          .map((label) => formatStdoutLogLine(label, '[server] x', AT))
          .filter((line) => /[ \t]$/.test(line))
      )
    )
    expect(offenders).toEqual([])
  })
})

/**
 * LOG↔TRACE CORRELATION — the condition `OtlpLogger` actually reads.
 *
 * `OtlpLogger` stamps a record's `traceId`/`spanId` from
 * `options.fiber.cache.span` (`OtlpLogger.js:170`). Every Sovrium log line
 * crosses onto the observability runtime to be emitted, and that crossing
 * starts a fresh fiber with no span. `logRecordEffect` therefore takes a
 * `parentSpan`, which joins the exported record to the request that produced
 * it.
 *
 * The test runs the EXACT effect the sink runs, on its own runtime with a
 * capturing logger, and asserts on `fiber.cache.span` — the field, not a proxy
 * for it. The negative control is the same call with no span.
 */
interface CapturedRecord {
  readonly span: Tracer.AnySpan | undefined
  readonly message: unknown
}

/** Capture `fiber.cache.span` for every record the logger set receives. */
const capturingLogger = (sink: CapturedRecord[]): Logger.Logger<unknown, void> =>
  Logger.make(({ message, fiber }) => {
    sink.push({ span: fiber.cache.span, message })
  })

const runCapturing = async (program: Effect.Effect<void>): Promise<CapturedRecord[]> => {
  const seen: CapturedRecord[] = []
  await Effect.runPromise(
    program.pipe(
      Effect.provide(
        Layer.merge(
          Logger.layer([capturingLogger(seen)]),
          Layer.succeed(References.MinimumLogLevel, 'Debug' as const)
        )
      )
    )
  )
  return seen
}

describe('logRecordEffect — the span a record carries', () => {
  test('a record emitted with a parent span reaches the logger inside that span', async () => {
    const span = await Effect.runPromise(Effect.makeSpan('probe'))

    const seen = await runCapturing(logRecordEffect('info', '[probe] correlated', undefined, span))

    expect(seen).toHaveLength(1)
    expect(seen[0]?.span?.spanId).toBe(span.spanId)
    expect(seen[0]?.span?.traceId).toBe(span.traceId)
  })

  test('NEGATIVE CONTROL — without a parent span the record carries none', async () => {
    const seen = await runCapturing(logRecordEffect('info', '[probe] uncorrelated'))

    expect(seen).toHaveLength(1)
    expect(seen[0]?.span).toBeUndefined()
  })
})

describe('redactExportPayload — bound query values never leave in an export', () => {
  const dump = 'Failed query: insert into "users" ("token") values ($1)\nparams: tok_live_123'

  test('a failed span exception event loses the values, keeps the statement', () => {
    const spans = {
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  name: 'records.create',
                  status: { code: 2, message: dump },
                  events: [
                    {
                      name: 'exception',
                      attributes: [
                        { key: 'exception.message', value: { stringValue: dump } },
                        {
                          key: 'exception.stacktrace',
                          value: {
                            stringValue: `DrizzleQueryError: ${dump}\n    at run (s.js:1:1)`,
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }
    const exported = JSON.stringify(redactExportPayload(spans))
    expect(exported).not.toContain('tok_live_123')
    expect(exported).toContain('values ($1)')
    expect(exported).toContain('at run (s.js:1:1)')
  })

  test('a log record body is redacted; numbers, booleans and non-plain objects pass through', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const payload = { body: { stringValue: dump }, severityNumber: 17, flag: true, bytes }
    const redacted = redactExportPayload(payload)
    expect(redacted.body.stringValue).not.toContain('tok_live_123')
    expect(redacted.severityNumber).toBe(17)
    expect(redacted.flag).toBe(true)
    expect(redacted.bytes).toBe(bytes)
  })
})
