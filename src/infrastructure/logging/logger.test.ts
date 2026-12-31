/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  Logger,
  LoggerSilent,
  logError,
  logInfo,
  logWarning,
  logWarningOnce,
  makeLoggerLayer,
  redactLogAttributes,
  REDACTED_LOG_VALUE,
  type TelemetrySink,
} from './logger'
import type { Tracer } from 'effect'

/**
 * Run `body` with stdout and stderr captured, restoring both afterwards.
 *
 * The streams are swapped on the process object for the duration of the call,
 * not through `mock.module()`, which would contaminate every later test file.
 */
const captureStreams = (body: () => void): { stdout: string; stderr: string } => {
  const out: string[] = []
  const err: string[] = []
  const realOut = process.stdout.write
  const realErr = process.stderr.write
  process.stdout.write = ((chunk: string | Uint8Array) =>
    out.push(String(chunk)) > 0) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array) =>
    err.push(String(chunk)) > 0) as typeof process.stderr.write
  try {
    body()
  } finally {
    process.stdout.write = realOut
    process.stderr.write = realErr
  }
  return { stdout: out.join(''), stderr: err.join('') }
}

describe('Logger service — what each level hands its sink', () => {
  interface Emitted {
    readonly level: string
    readonly message: string
    readonly cause: unknown
    readonly attributes: unknown
  }

  const emitted = async (program: Effect.Effect<void, never, Logger>) => {
    const lines: Emitted[] = []
    const sink: TelemetrySink = (level, message, cause, context) => {
      lines.push({ level, message, cause, attributes: context.attributes })
    }
    await Effect.runPromise(program.pipe(Effect.provide(makeLoggerLayer(sink))))
    return lines
  }

  test('info, warn and debug pass level, message and attributes, never a cause', async () => {
    const lines = await emitted(
      Effect.gen(function* () {
        const logger = yield* Logger
        yield* logger.info('[boot] ready', { port: '3000' })
        yield* logger.warn('[config] SMTP not set')
        yield* logger.debug('[probe] tick')
      })
    )

    expect(lines).toEqual([
      { level: 'info', message: '[boot] ready', cause: undefined, attributes: { port: '3000' } },
      { level: 'warn', message: '[config] SMTP not set', cause: undefined, attributes: undefined },
      { level: 'debug', message: '[probe] tick', cause: undefined, attributes: undefined },
    ])
  })

  test('error forwards the cause unchanged', async () => {
    const boom = new Error('boom')
    const lines = await emitted(
      Effect.gen(function* () {
        const logger = yield* Logger
        yield* logger.error('[db] write failed', boom)
      })
    )

    expect(lines).toHaveLength(1)
    expect(lines[0]?.level).toBe('error')
    expect(lines[0]?.cause).toBe(boom)
  })
})

test('LoggerSilent writes nothing to either stream', async () => {
  const program = Effect.gen(function* () {
    const logger = yield* Logger
    yield* logger.info('This should be silent')
    yield* logger.error('This should also be silent', new Error('quiet'))
  })

  const streams = captureStreams(() => {
    Effect.runSync(program.pipe(Effect.provide(LoggerSilent)))
  })

  expect(streams).toEqual({ stdout: '', stderr: '' })
})

describe('convenience functions outside an Effect', () => {
  test('logInfo writes the message to stdout', () => {
    const streams = captureStreams(() => logInfo('[boot] convenience info'))

    expect(streams.stdout).toMatch(/^\d{2}:\d{2}:\d{2} \[boot\] convenience info\n$/)
    expect(streams.stderr).toBe('')
  })

  test('logWarning writes a Warning line to stderr', () => {
    const streams = captureStreams(() => logWarning('[config] convenience warning'))

    expect(streams.stderr).toContain('Warning: [config] convenience warning')
    expect(streams.stdout).toBe('')
  })

  test('logWarningOnce prints a message the first time only, and each distinct message once', () => {
    const streams = captureStreams(() => {
      logWarningOnce('[markdown] once-only content/note.md')
      logWarningOnce('[markdown] once-only content/note.md')
      logWarningOnce('[markdown] once-only content/legal.md')
    })

    expect(streams.stderr.split('once-only content/note.md')).toHaveLength(2)
    expect(streams.stderr).toContain('once-only content/legal.md')
  })

  test('logError writes the line and the FULL cause chain to stderr', () => {
    const cause = new Error('wrapper', { cause: new Error('driver refused') })
    const streams = captureStreams(() => logError('[db] convenience error', cause))

    expect(streams.stderr).toContain('Error: [db] convenience error')
    expect(streams.stderr).toContain('Error: wrapper')
    expect(streams.stderr).toContain('Caused by: Error: driver refused')
  })
})

/**
 * LOG↔TRACE CORRELATION — the service half.
 *
 * `observability-runtime.test.ts` proves the other half: a record emitted with
 * a parent span reaches the logger inside that span, which is the condition
 * `OtlpLogger` reads to stamp a `traceId`. This proves the service supplies it
 * — that a `logger.error(...)` written inside a request's span hands that span
 * across the runtime hop instead of dropping it.
 *
 * The sink is injected rather than mocked: `mock.module()` contaminates Bun's
 * module cache for every later test file in the process.
 */
describe('Logger service — the span a line is written under', () => {
  interface Line {
    readonly level: string
    readonly message: string
    readonly span: Tracer.Span | undefined
  }

  const run = async (
    wrap: (p: Effect.Effect<void, never, Logger>) => Effect.Effect<void, never, Logger>
  ) => {
    const lines: Line[] = []
    const sink: TelemetrySink = (level, message, _cause, context) => {
      lines.push({ level, message, span: context.parentSpan as Tracer.Span | undefined })
    }
    const program = Effect.gen(function* () {
      const logger = yield* Logger
      yield* logger.error('[probe] failed', new Error('boom'), { 'request.id': 'r-1' })
    })
    await Effect.runPromise(wrap(program).pipe(Effect.provide(makeLoggerLayer(sink))))
    return lines
  }

  test('a line written inside a span carries that span to the sink', async () => {
    const lines = await run((p) => p.pipe(Effect.withSpan('http.server GET /probe')))

    expect(lines).toHaveLength(1)
    expect(lines[0]?.level).toBe('error')
    expect(lines[0]?.span?.name).toBe('http.server GET /probe')
  })

  test('NEGATIVE CONTROL — outside a span it carries none', async () => {
    const lines = await run((p) => p)

    expect(lines).toHaveLength(1)
    expect(lines[0]?.span).toBeUndefined()
  })
})

describe('default redaction of credential attributes', () => {
  const FAKE_TOKEN = 'sk_live_canary_9f8e7d6c5b4a'

  test('canary: a token logged through the service never reaches the sink', async () => {
    const seen: string[] = []
    const sink: TelemetrySink = (_level, message, cause, context) => {
      seen.push(JSON.stringify({ message, cause: String(cause), attributes: context.attributes }))
    }
    await Effect.runPromise(
      Effect.gen(function* () {
        const logger = yield* Logger
        yield* logger.info('[connections] refreshed', {
          'sovrium.connection.access_token': FAKE_TOKEN,
        })
        yield* logger.warn('[webhook] refused', {
          'http.request.header.authorization': `Bearer ${FAKE_TOKEN}`,
        })
        yield* logger.error('[auth] failed', undefined, { 'x-api-key': FAKE_TOKEN })
        yield* logger.debug('[probe] header', { forwarded: `Bearer ${FAKE_TOKEN}` })
      }).pipe(Effect.provide(makeLoggerLayer(sink)))
    )
    expect(seen).toHaveLength(4)
    expect(seen.join('\n')).not.toContain(FAKE_TOKEN)
  })

  test('the key survives and only the value is replaced', () => {
    expect(
      redactLogAttributes({ 'set-cookie': 'session=abc', jobId: 'j-1', Password: 'hunter2' })
    ).toEqual({ 'set-cookie': REDACTED_LOG_VALUE, jobId: 'j-1', Password: REDACTED_LOG_VALUE })
  })

  test.each([
    'authorization',
    'cookie',
    'set-cookie',
    'refresh_token',
    'client_secret',
    'password',
    'api_key',
    'api-key',
    'apikey',
    'private_key',
    'private-key',
  ])('%s is redacted', (key) => {
    expect(redactLogAttributes({ [key]: 'v' })).toEqual({ [key]: REDACTED_LOG_VALUE })
  })

  test('an ordinary attribute and an absent record pass through', () => {
    expect(redactLogAttributes({ 'request.id': 'r-1', port: '3000' })).toEqual({
      'request.id': 'r-1',
      port: '3000',
    })
    expect(redactLogAttributes(undefined)).toBeUndefined()
  })
})
