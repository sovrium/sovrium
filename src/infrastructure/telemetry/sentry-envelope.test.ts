/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Exit, Option } from 'effect'
import { MAX_COLLECTED_SPANS } from './request-trace-context'
import {
  buildEnvelope,
  buildEventFromError,
  buildTransaction,
  redactUrlQueryValues,
  toSentrySpanStatus,
  type EventMeta,
} from './sentry-envelope'
import type { Tracer } from 'effect'

const META: EventMeta = {
  release: 'sovrium@0.18.0',
  environment: 'test',
  serverName: 'test-host',
}

describe('redactUrlQueryValues', () => {
  test('When there is no query string Then the URL is unchanged', () => {
    expect(redactUrlQueryValues('https://app.example.com/accept-invitation')).toBe(
      'https://app.example.com/accept-invitation'
    )
  })

  test('When a parameter carries a credential Then the value is replaced but the name survives', () => {
    // A query value is redacted whatever its name: a report of a failed request
    // keeps the names only.
    const redacted = redactUrlQueryValues(
      'https://app.example.com/accept-invitation?token=live-secret-abc123'
    )

    expect(redacted).toBe('https://app.example.com/accept-invitation?token=[REDACTED]')
    expect(redacted).not.toContain('live-secret-abc123')
  })

  test('When a parameter is innocuous Then it is STILL redacted', () => {
    // Unconditional by design. An allowlist of "safe" names cannot be kept
    // accurate over a config-driven query surface, and a denylist of
    // "sensitive" names is the forget-one-and-leak pattern this avoids.
    expect(redactUrlQueryValues('https://app.example.com/list?page=2')).toBe(
      'https://app.example.com/list?page=[REDACTED]'
    )
  })

  test('When several parameters are present Then every value is redacted and every name kept', () => {
    const redacted = redactUrlQueryValues('https://app.example.com/x?token=secret&page=2&sort=asc')

    expect(redacted).toBe(
      'https://app.example.com/x?token=[REDACTED]&page=[REDACTED]&sort=[REDACTED]'
    )
    expect(redacted).not.toContain('secret')
  })

  test('When an OAuth callback carries ?code= Then the authorization code is redacted', () => {
    // Both OAuth callbacks read `?code=`; an authorization code is a credential.
    expect(
      redactUrlQueryValues('https://app.example.com/api/connections/callback?code=oauth-code-xyz')
    ).toBe('https://app.example.com/api/connections/callback?code=[REDACTED]')
  })

  test('When the same parameter repeats Then each occurrence is redacted', () => {
    expect(redactUrlQueryValues('https://app.example.com/x?id=1&id=2')).toBe(
      'https://app.example.com/x?id=[REDACTED]&id=[REDACTED]'
    )
  })

  test('When a value contains an "=" Then only the first separator splits name from value', () => {
    const redacted = redactUrlQueryValues('https://app.example.com/x?jwt=aaa=bbb=ccc')

    expect(redacted).toBe('https://app.example.com/x?jwt=[REDACTED]')
    expect(redacted).not.toContain('bbb')
  })

  test('When a parameter has no value Then the bare name passes through', () => {
    // `?flag` has no value to redact — it IS a name, and names are kept.
    expect(redactUrlQueryValues('https://app.example.com/x?flag')).toBe(
      'https://app.example.com/x?flag'
    )
  })

  test('When a value is empty Then it is still marked redacted', () => {
    expect(redactUrlQueryValues('https://app.example.com/x?token=')).toBe(
      'https://app.example.com/x?token=[REDACTED]'
    )
  })

  describe('never throws — telemetry must not affect the observed request', () => {
    test('When the URL is relative Then it is redacted without a parse error', () => {
      // `new URL('/x?token=1')` would THROW (no base). The helper is a pure
      // string transform precisely so a reporter can never lose a crash report
      // to a URL-parsing failure.
      expect(redactUrlQueryValues('/accept-invitation?token=secret')).toBe(
        '/accept-invitation?token=[REDACTED]'
      )
    })

    test('When the URL is malformed Then it is redacted without a parse error', () => {
      expect(redactUrlQueryValues('::::not a url::::?token=secret')).toBe(
        '::::not a url::::?token=[REDACTED]'
      )
    })

    test('When the query is empty Then the URL is returned unchanged', () => {
      expect(redactUrlQueryValues('https://app.example.com/x?')).toBe('https://app.example.com/x?')
    })

    test('When the input is an empty string Then it is returned unchanged', () => {
      expect(redactUrlQueryValues('')).toBe('')
    })
  })
})

/**
 * Build an `n`-deep cause chain: `level-0` is the ROOT cause (oldest),
 * `level-(n-1)` is the outermost wrapper (newest).
 */
const chainOfDepth = (depth: number): Error =>
  Array.from({ length: depth - 1 }).reduce<Error>(
    (cause, _, index) => new Error(`level-${index + 1}`, { cause }),
    new Error('level-0')
  )

describe('buildEventFromError cause chain', () => {
  test('When the request path carries a calendar feed token Then the report names the template', () => {
    const token = 'c'.repeat(64)
    const event = buildEventFromError(new Error('boom'), META, {
      method: 'GET',
      url: `https://app.example.com/api/tables/meetings/calendar-feed/${token}.ics?x=1`,
      headers: {},
    })

    expect(JSON.stringify(event)).not.toContain(token)
    expect(event.request?.url).toContain('/api/tables/meetings/calendar-feed/:token.ics')
  })

  test('When an error has NO cause Then a single value is emitted, unchanged', () => {
    // Regression guard: the overwhelmingly common shape must not shift.
    const event = buildEventFromError(new Error('boom'), META)

    expect(event.exception.values).toHaveLength(1)
    expect(event.exception.values[0]?.type).toBe('Error')
    expect(event.exception.values[0]?.value).toBe('boom')
    expect(Array.isArray(event.exception.values[0]?.stacktrace.frames)).toBe(true)
  })

  test('When a wrapper carries a cause Then BOTH links are emitted oldest-first', () => {
    // A wrapper whose message names the operation, over the driver error that
    // says what failed.
    const root = new Error('SQLITE_CONSTRAINT: NOT NULL constraint failed: projects.owner_id')
    const wrapper = new Error('Failed to create record in projects', { cause: root })
    wrapper.name = 'DatabaseError'

    const event = buildEventFromError(wrapper, META)

    expect(event.exception.values).toHaveLength(2)
    // Sentry sorts a cause chain OLDEST to NEWEST: the root cause is values[0],
    // the outermost wrapper is last.
    expect(event.exception.values[0]?.value).toBe(
      'SQLITE_CONSTRAINT: NOT NULL constraint failed: projects.owner_id'
    )
    expect(event.exception.values[1]?.type).toBe('DatabaseError')
    expect(event.exception.values[1]?.value).toBe('Failed to create record in projects')
  })

  test('When the chain is three deep Then the oldest-first ordering holds', () => {
    const event = buildEventFromError(chainOfDepth(3), META)

    expect(event.exception.values.map((v) => v.value)).toEqual(['level-0', 'level-1', 'level-2'])
  })

  test('When the chain is four deep Then every link carries its own stacktrace', () => {
    const event = buildEventFromError(chainOfDepth(4), META)

    expect(event.exception.values).toHaveLength(4)
    expect(event.exception.values.every((v) => Array.isArray(v.stacktrace.frames))).toBe(true)
  })

  test('When the chain is exactly at the cap Then nothing is elided', () => {
    const event = buildEventFromError(chainOfDepth(5), META)

    expect(event.exception.values.map((v) => v.value)).toEqual([
      'level-0',
      'level-1',
      'level-2',
      'level-3',
      'level-4',
    ])
    expect(JSON.stringify(event)).not.toContain('elided')
  })

  test('When the chain is 7 deep Then BOTH ends survive and the gap is marked', () => {
    const event = buildEventFromError(chainOfDepth(7), META)

    expect(event.exception.values).toHaveLength(5)
    // values[0] is the ROOT (annotated with the elision), and the LAST element
    // is still the outermost wrapper — the element the backend titles and
    // groups on, so grouping is unchanged by compression.
    expect(event.exception.values[0]?.value).toBe('level-0 [2 intermediate links elided]')
    expect(event.exception.values.at(-1)?.value).toBe('level-6')
    expect(event.exception.values.map((v) => v.value)).toEqual([
      'level-0 [2 intermediate links elided]',
      'level-3',
      'level-4',
      'level-5',
      'level-6',
    ])
  })

  test('When the chain is very deep Then the ROOT is never dropped', () => {
    // A plain outermost-N prefix would discard `level-0` here, the root cause.
    const event = buildEventFromError(chainOfDepth(30), META)

    expect(event.exception.values).toHaveLength(5)
    expect(event.exception.values[0]?.value).toBe('level-0 [25 intermediate links elided]')
    expect(event.exception.values.at(-1)?.value).toBe('level-29')
  })

  test('When the chain exceeds the hard walk cap Then it terminates without throwing', () => {
    const event = buildEventFromError(chainOfDepth(200), META)

    expect(event.exception.values).toHaveLength(5)
    expect(event.exception.values.at(-1)?.value).toBe('level-199')
  })

  test('When the chain is the real-world 2-deep shape Then no elision annotation appears', () => {
    const event = buildEventFromError(new Error('wrapper', { cause: new Error('root') }), META)

    expect(event.exception.values.map((v) => v.value)).toEqual(['root', 'wrapper'])
    expect(JSON.stringify(event)).not.toContain('elided')
  })

  test('When two errors cause each other Then the walk terminates', () => {
    const a = new Error('a')
    const b = new Error('b', { cause: a })
    // Deliberate cycle under test.
    ;(a as { cause?: unknown }).cause = b

    const event = buildEventFromError(b, META)

    expect(event.exception.values.length).toBeLessThanOrEqual(5)
    expect(event.exception.values.map((v) => v.value)).toEqual(['a', 'b'])
  })

  test('When an error causes itself Then the walk terminates', () => {
    const self = new Error('self')
    // Deliberate cycle under test.
    ;(self as { cause?: unknown }).cause = self

    const event = buildEventFromError(self, META)

    expect(event.exception.values).toHaveLength(1)
    expect(event.exception.values[0]?.value).toBe('self')
  })

  test('When the cause is a string Then it is coerced into its own link', () => {
    const event = buildEventFromError(new Error('wrapper', { cause: 'ECONNREFUSED' }), META)

    expect(event.exception.values).toHaveLength(2)
    expect(event.exception.values[0]?.value).toBe('ECONNREFUSED')
    expect(event.exception.values[1]?.value).toBe('wrapper')
  })

  test('When the cause is a plain object Then it is coerced without throwing', () => {
    const event = buildEventFromError(
      new Error('wrapper', { cause: { code: 'SQLITE_BUSY' } }),
      META
    )

    expect(event.exception.values).toHaveLength(2)
    expect(event.exception.values[1]?.value).toBe('wrapper')
  })

  test('When the cause is null Then the chain stops at the wrapper', () => {
    // `null` is an EXPLICITLY-set cause, not an absent one — it must not be
    // coerced into a bogus "null" link.
    const event = buildEventFromError(new Error('wrapper', { cause: null }), META)

    expect(event.exception.values).toHaveLength(1)
    expect(event.exception.values[0]?.value).toBe('wrapper')
  })

  test('When the cause resists string coercion Then no crash report is lost', () => {
    // `String(Object.create(null))` THROWS. Telemetry must never drop a report
    // to a coercion failure (the file's totality doctrine).
    const event = buildEventFromError(new Error('wrapper', { cause: Object.create(null) }), META)

    expect(event.exception.values).toHaveLength(2)
    expect(event.exception.values[1]?.value).toBe('wrapper')
  })

  test('When a non-Error is thrown with no cause Then the existing coercion is unchanged', () => {
    const event = buildEventFromError('plain string failure', META)

    expect(event.exception.values).toHaveLength(1)
    expect(event.exception.values[0]?.value).toBe('plain string failure')
  })
})

describe('buildEventFromError bound query values', () => {
  test('a failed write reports its statement but never its bound values', () => {
    const driver = new Error('duplicate key value violates unique constraint "users_email_key"')
    driver.name = 'PostgresError'
    const query = new Error(
      'Failed query: insert into "users" ("email") values ($1)\nparams: someone@example.com',
      { cause: driver }
    )
    query.name = 'DrizzleQueryError'
    const wrapper = new Error('Failed to create record in users', { cause: query })
    wrapper.name = 'DatabaseError'

    const serialised = JSON.stringify(buildEventFromError(wrapper, META))

    expect(serialised).not.toContain('someone@example.com')
    expect(serialised).toContain('values ($1)')
    expect(serialised).toContain('users_email_key')
  })
})

describe('buildEventFromError request context', () => {
  test('When the erroring request carried a query credential Then it never reaches the event', () => {
    const event = buildEventFromError(new Error('boom'), META, {
      method: 'GET',
      url: 'https://app.example.com/accept-invitation?token=live-secret-abc123&page=2',
      headers: { 'user-agent': 'test' },
    })

    expect(event.request?.url).toBe(
      'https://app.example.com/accept-invitation?token=[REDACTED]&page=[REDACTED]'
    )
    // Belt-and-braces: the secret is absent from the ENTIRE serialized payload,
    // not merely from the URL field.
    expect(JSON.stringify(event)).not.toContain('live-secret-abc123')
  })

  test('When there is no request context Then no request block is emitted', () => {
    const event = buildEventFromError(new Error('boom'), META)

    expect(event.request).toBeUndefined()
  })

  test('When the error is a CHAIN Then the request block is still built and scrubbed', () => {
    // Redaction and header allowlisting are orthogonal to the cause walk — the
    // multi-value path must not bypass either.
    const event = buildEventFromError(new Error('wrapper', { cause: new Error('root') }), META, {
      method: 'POST',
      url: 'https://app.example.com/api/records?token=live-secret-abc123',
      headers: { 'user-agent': 'test', cookie: 'session=should-never-ship' },
    })

    expect(event.exception.values).toHaveLength(2)
    expect(event.request?.method).toBe('POST')
    expect(event.request?.url).toBe('https://app.example.com/api/records?token=[REDACTED]')
    expect(event.request?.headers).toEqual({ 'user-agent': 'test' })
    expect(JSON.stringify(event)).not.toContain('should-never-ship')
    expect(JSON.stringify(event)).not.toContain('live-secret-abc123')
  })
})

describe('toSentrySpanStatus', () => {
  // The mapping an operator sorts a GlitchTip transaction list by: a failed
  // request is filed under what it answered, never as a success.
  const CASES: ReadonlyArray<readonly [number, string]> = [
    [200, 'ok'],
    [201, 'ok'],
    [204, 'ok'],
    [301, 'ok'],
    [304, 'ok'],
    [400, 'invalid_argument'],
    [401, 'unauthenticated'],
    [403, 'permission_denied'],
    [404, 'not_found'],
    [409, 'already_exists'],
    [429, 'resource_exhausted'],
    [500, 'internal_error'],
    [501, 'unimplemented'],
    [503, 'unavailable'],
    [504, 'deadline_exceeded'],
  ]

  test.each(CASES)('When the status is %i Then it maps to %s', (code, expected) => {
    expect(toSentrySpanStatus(code)).toBe(expected)
  })

  test('When the status has no canonical mapping Then it is unknown_error, never ok', () => {
    // A code we do not recognise is not evidence of success, so it never reads
    // as 'ok'.
    expect(toSentrySpanStatus(418)).toBe('unknown_error')
    expect(toSentrySpanStatus(451)).toBe('unknown_error')
    expect(toSentrySpanStatus(599)).toBe('unknown_error')
  })
})

/**
 * Build a finished span without touching the Effect runtime.
 *
 * Dependency injection over `mock.module()`, deliberately: mocking a module
 * contaminates Bun's process-global module cache for every other test file (see
 * CLAUDE.md → Unit Test Mocking). A `Tracer.Span` is a plain structural object,
 * so a literal is a faithful stand-in — and the fields this file reads
 * (`spanId`, `name`, `traceId`, `parent`, `status`) are all it touches.
 */
const endedSpan = (
  overrides: {
    readonly name?: string
    readonly spanId?: string
    readonly traceId?: string
    readonly parentSpanId?: string
    readonly startNanos?: bigint
    readonly endNanos?: bigint
  } = {}
): Tracer.Span => {
  const parentSpanId = overrides.parentSpanId
  return {
    _tag: 'Span',
    name: overrides.name ?? 'page.render /home',
    spanId: overrides.spanId ?? 'aaaaaaaaaaaaaaaa',
    traceId: overrides.traceId ?? 'f'.repeat(32),
    parent:
      parentSpanId === undefined
        ? Option.none()
        : Option.some({
            _tag: 'ExternalSpan',
            spanId: parentSpanId,
            traceId: overrides.traceId ?? 'f'.repeat(32),
            sampled: true,
            annotations: Context.empty(),
          }),
    annotations: Context.empty(),
    status: {
      _tag: 'Ended',
      startTime: overrides.startNanos ?? 1_000_000_000n,
      endTime: overrides.endNanos ?? 2_000_000_000n,
      exit: Exit.void,
    },
    attributes: new Map(),
    links: [],
    sampled: true,
    kind: 'internal',
    end: () => {},
    attribute: () => {},
    event: () => {},
    addLinks: () => {},
  }
}

/** A span the request never finished — no end time, so no honest duration. */
const startedSpan = (name: string): Tracer.Span => {
  const span = endedSpan({ name })
  return { ...span, status: { _tag: 'Started', startTime: 1_000_000_000n } }
}

const TX_BASE = {
  name: 'GET /',
  startMs: 1_700_000_000_000,
  endMs: 1_700_000_000_500,
  meta: META,
  httpStatus: 200,
} as const

describe('buildTransaction identity', () => {
  test('When a root span id is supplied Then the trace context uses it verbatim', () => {
    // This is what makes a GlitchTip transaction joinable to its OTLP trace.
    const tx = buildTransaction({
      ...TX_BASE,
      traceId: 'a'.repeat(32),
      spanId: 'b'.repeat(16),
    })

    expect(tx.contexts.trace.trace_id).toBe('a'.repeat(32))
    expect(tx.contexts.trace.span_id).toBe('b'.repeat(16))
  })

  test('When the request never entered Effect Then random ids of the right width are minted', () => {
    // The fallback exists only for routes that run no Effect program at all
    // (`GET /api/health`). Omitting contexts.trace entirely would make the
    // payload a degraded transaction rather than an honest span-free one.
    const tx = buildTransaction(TX_BASE)

    expect(tx.contexts.trace.trace_id).toMatch(/^[0-9a-f]{32}$/)
    expect(tx.contexts.trace.span_id).toMatch(/^[0-9a-f]{16}$/)
  })

  test('When the request failed Then the status and the tag both report it', () => {
    const tx = buildTransaction({ ...TX_BASE, httpStatus: 500 })

    expect(tx.contexts.trace.status).toBe('internal_error')
    expect(tx.tags['http.status_code']).toBe('500')
  })
})

describe('buildTransaction spans', () => {
  test('When a span has ENDED Then it is projected in GlitchTip flat shape', () => {
    const tx = buildTransaction({
      ...TX_BASE,
      spans: [
        endedSpan({
          name: 'page.render /home',
          spanId: '0123456789abcdef',
          traceId: 'c'.repeat(32),
          parentSpanId: 'fedcba9876543210',
        }),
      ],
    })

    expect(tx.spans).toHaveLength(1)
    expect(tx.spans[0]?.span_id).toBe('0123456789abcdef')
    // `op` is the grouping key GlitchTip aggregates on: the name's first token.
    expect(tx.spans[0]?.op).toBe('page.render')
    expect(tx.spans[0]?.description).toBe('page.render /home')
    expect(tx.spans[0]?.start_timestamp).toBe(1)
    expect(tx.spans[0]?.timestamp).toBe(2)
    // The receiver's SpanSchema declares neither field, so parentage rides in
    // `data` (a free-form JsonValue) instead of being silently dropped.
    expect(tx.spans[0]?.data).toEqual({
      trace_id: 'c'.repeat(32),
      parent_span_id: 'fedcba9876543210',
    })
  })

  test('When a span is still STARTED Then it is skipped rather than sent with a 0 duration', () => {
    // GlitchTip computes duration as `timestamp - start_timestamp` with a 0.0
    // fallback, so emitting an unfinished span publishes a fabricated zero.
    const tx = buildTransaction({
      ...TX_BASE,
      spans: [startedSpan('db.query'), endedSpan({ name: 'page.render' })],
    })

    expect(tx.spans).toHaveLength(1)
    expect(tx.spans[0]?.op).toBe('page.render')
  })

  test('When no spans are collected Then spans[] is empty and no span is invented', () => {
    expect(buildTransaction(TX_BASE).spans).toEqual([])
  })

  test('When an op exceeds 255 chars Then it is truncated client-side', () => {
    // The server truncates silently, so a client-side truncation is the only
    // way we can know what was actually stored.
    const tx = buildTransaction({ ...TX_BASE, spans: [endedSpan({ name: 'x'.repeat(400) })] })

    expect(tx.spans[0]?.op).toHaveLength(255)
    expect(tx.spans[0]?.description).toHaveLength(400)
  })

  test('When the collector filled to its cap Then all 1000 spans serialize under 5 MB', () => {
    // The box stops at MAX_COLLECTED_SPANS (1000), matching GlitchTip's
    // MAX_SPANS_PER_TRANSACTION. A cap that still produces a multi-megabyte
    // envelope would be a cap in name only.
    const spans = Array.from({ length: MAX_COLLECTED_SPANS }, (_unused, index) =>
      endedSpan({
        name: `db.query statement-${index}`,
        spanId: index.toString(16).padStart(16, '0'),
      })
    )
    const tx = buildTransaction({ ...TX_BASE, spans, droppedSpans: 7 })

    expect(tx.spans).toHaveLength(MAX_COLLECTED_SPANS)
    expect(Buffer.byteLength(buildEnvelope(tx.event_id, 'transaction', tx))).toBeLessThan(5_000_000)
    expect(tx.measurements['spans.dropped']?.value).toBe(7)
  })
})

describe('buildTransaction measurements', () => {
  test('When a DB query count is supplied Then it rides as a unit-less measurement', () => {
    const tx = buildTransaction({ ...TX_BASE, dbQueryCount: 7 })

    expect(tx.measurements['db.queries']).toEqual({ value: 7, unit: 'none' })
  })

  test('When nothing was dropped Then no spans.dropped measurement is emitted', () => {
    const tx = buildTransaction({ ...TX_BASE, droppedSpans: 0 })

    expect(tx.measurements['spans.dropped']).toBeUndefined()
  })
})
