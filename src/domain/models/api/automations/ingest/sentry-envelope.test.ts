/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  sentryEnvelopeHeaderSchema,
  sentryEnvelopeItemHeaderSchema,
  sentryEventSchema,
  sentryIngestEventSchema,
  sentryIngestTransactionSchema,
  sentryTransactionSchema,
  telemetryEventDataSchema,
  telemetryTransactionDataSchema,
  type SentryEvent,
  type SentryTransaction,
} from './sentry-envelope'

/** An event exactly as Sovrium's emitter builds one for `GET /test/error`. */
const emitterEvent: SentryEvent = {
  event_id: '9f2c4e1ab37d4c5e8a6b0f1d2e3c4b5a',
  timestamp: 1_791_552_000.25,
  platform: 'javascript',
  level: 'error',
  release: 'sovrium@0.34.1',
  environment: 'production',
  server_name: 'fleet-01',
  exception: {
    values: [
      {
        type: 'Error',
        value: 'Test error',
        stacktrace: {
          frames: [
            {
              filename: '/srv/app/src/presentation/api/pages/page-routes.ts',
              function: 'handler',
              lineno: 459,
              colno: 11,
              in_app: true,
            },
          ],
        },
      },
    ],
  },
  request: {
    method: 'GET',
    url: 'https://hello.example.com/test/error?ref=[REDACTED]',
    headers: { 'user-agent': 'curl/8.7.1' },
  },
}

/** A transaction exactly as Sovrium's emitter builds one. */
const emitterTransaction: SentryTransaction = {
  event_id: '0a1b2c3d4e5f60718293a4b5c6d7e8f9',
  type: 'transaction',
  transaction: 'GET /api/tables/:id/records',
  start_timestamp: 1_791_552_000.1,
  timestamp: 1_791_552_000.142,
  platform: 'javascript',
  release: 'sovrium@0.34.1',
  environment: 'production',
  contexts: {
    trace: {
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: '00f067aa0ba902b7',
      op: 'http.server',
      status: 'ok',
    },
  },
  spans: [
    {
      span_id: 'b7ad6b7169203331',
      op: 'db.query',
      description: 'db.query select records',
      start_timestamp: 1_791_552_000.11,
      timestamp: 1_791_552_000.13,
      status: 'ok',
      data: { trace_id: '4bf92f3577b34da6a3ce929d0e0e4736', parent_span_id: '00f067aa0ba902b7' },
    },
  ],
  tags: { 'http.status_code': '200' },
  measurements: { 'db.queries': { value: 3, unit: 'none' } },
}

describe('the emitter writes only what the receiver reads', () => {
  test('an emitted event encodes and decodes with the lax ingest schema, keeping every field', () => {
    const wire = JSON.parse(JSON.stringify(Schema.encodeSync(sentryEventSchema)(emitterEvent)))
    const read = Schema.decodeUnknownSync(sentryIngestEventSchema)(wire)
    expect(read.level).toBe('error')
    expect(read.server_name).toBe('fleet-01')
    expect(read.exception).toEqual(emitterEvent.exception)
    expect(read.request).toEqual(emitterEvent.request)
  })

  test('an emitted transaction encodes and decodes with the lax ingest schema, keeping every field', () => {
    const wire = JSON.parse(
      JSON.stringify(Schema.encodeSync(sentryTransactionSchema)(emitterTransaction))
    )
    const read = Schema.decodeUnknownSync(sentryIngestTransactionSchema)(wire)
    expect(read.transaction).toBe('GET /api/tables/:id/records')
    expect(read.contexts?.trace?.trace_id).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
    expect(read.spans).toEqual(emitterTransaction.spans)
    expect(read.measurements?.['db.queries']?.value).toBe(3)
  })

  test('the strict event schema refuses what the emitter never writes', () => {
    expect(() =>
      Schema.decodeUnknownSync(sentryEventSchema)({ ...emitterEvent, level: 'warning' })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(sentryTransactionSchema)({
        ...emitterTransaction,
        type: 'event',
      })
    ).toThrow()
  })
})

describe('the receiver reads what other Sentry-compatible clients send', () => {
  test('a Python warning with a date-string timestamp and a bare exception list', () => {
    const read = Schema.decodeUnknownSync(sentryIngestEventSchema)({
      event_id: 'fc6d8c0c43fc4630ad850ee518f1b9d0',
      timestamp: '2026-10-09T08:15:42.123Z',
      platform: 'python',
      level: 'warning',
      exception: [
        {
          type: 'ValueError',
          value: "invalid literal for int() with base 10: 'abc'",
          module: 'builtins',
          stacktrace: {
            frames: [{ filename: 'billing/charge.py', function: 'charge', lineno: 42 }],
          },
        },
      ],
      tags: [['region', 'eu-west']],
      sdk: { name: 'sentry.python', version: '2.18.0' },
      breadcrumbs: { values: [] },
    })
    expect(read.level).toBe('warning')
    expect(read.timestamp).toBe('2026-10-09T08:15:42.123Z')
    expect(Array.isArray(read.exception)).toBe(true)
    expect(read).not.toHaveProperty('sdk')
  })

  test('a message event without any exception, from a browser SDK', () => {
    const read = Schema.decodeSync(sentryIngestEventSchema)({
      platform: 'javascript',
      level: 'info',
      logentry: { formatted: 'Checkout started for cart 8812' },
      request: { url: 'https://shop.example.com/checkout', headers: [['Referer', 'x']] },
    })
    expect(read.logentry?.formatted).toBe('Checkout started for cart 8812')
    expect(read.exception).toBeUndefined()
  })

  test('envelope framing: a header without dsn, an item header with or without length', () => {
    expect(
      Schema.decodeSync(sentryEnvelopeHeaderSchema)({
        event_id: '9f2c4e1ab37d4c5e8a6b0f1d2e3c4b5a',
        sent_at: '2026-10-09T08:15:42.200Z',
      }).dsn
    ).toBeUndefined()
    expect(
      Schema.decodeSync(sentryEnvelopeItemHeaderSchema)({ type: 'event' }).length
    ).toBeUndefined()
    expect(
      Schema.decodeSync(sentryEnvelopeItemHeaderSchema)({
        type: 'attachment',
        length: 11,
        filename: 'log.txt',
        content_type: 'text/plain',
      }).length
    ).toBe(11)
    expect(() => Schema.decodeUnknownSync(sentryEnvelopeItemHeaderSchema)({ length: 3 })).toThrow()
  })
})

describe('the normalised trigger data', () => {
  test('an event: kind, ISO time, title, culprit and the chain with relative filenames', () => {
    const data = Schema.decodeSync(telemetryEventDataSchema)({
      kind: 'event',
      event_id: '9f2c4e1ab37d4c5e8a6b0f1d2e3c4b5a',
      timestamp: '2026-10-09T08:00:00.250Z',
      level: 'error',
      title: 'Error: Test error',
      culprit: 'src/presentation/api/pages/page-routes.ts in handler',
      exception: [
        {
          type: 'Error',
          value: 'Test error',
          frames: [{ filename: 'src/presentation/api/pages/page-routes.ts', in_app: true }],
        },
      ],
      release: 'sovrium@0.34.1',
      tags: { region: 'eu-west' },
    })
    expect(data.kind).toBe('event')
    expect(data.exception[0]?.frames[0]?.filename).toBe('src/presentation/api/pages/page-routes.ts')
    expect(() =>
      Schema.decodeUnknownSync(telemetryEventDataSchema)({ ...data, kind: 'transaction' })
    ).toThrow()
  })

  test('a transaction: name, timing, http status, query count and spans', () => {
    const data = Schema.decodeSync(telemetryTransactionDataSchema)({
      kind: 'transaction',
      name: 'GET /api/tables/:id/records',
      op: 'http.server',
      status: 'ok',
      http_status: 200,
      start: '2026-10-09T08:00:00.100Z',
      end: '2026-10-09T08:00:00.142Z',
      duration_ms: 42,
      db_queries: 3,
      trace_id: '4bf92f3577b34da6a3ce929d0e0e4736',
      span_id: '00f067aa0ba902b7',
      spans: [{ span_id: 'b7ad6b7169203331', op: 'db.query', duration_ms: 20 }],
    })
    expect(data.duration_ms).toBe(42)
    expect(data.spans).toHaveLength(1)
    expect(() =>
      Schema.decodeUnknownSync(telemetryTransactionDataSchema)({ ...data, duration_ms: '42' })
    ).toThrow()
  })
})
