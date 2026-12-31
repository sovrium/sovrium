/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  normaliseSentryEvent,
  normaliseSentryItem,
  normaliseSentryTransaction,
  parseSentryEnvelope,
  relativeFrameFilename,
} from './sentry-envelope-ingest-service'

const NOW = new Date('2026-10-09T08:00:00.000Z')
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const lines = (...parts: readonly unknown[]): string =>
  `${parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join('\n')}\n`

const pythonWarning = {
  event_id: 'a1',
  timestamp: '2026-10-09T08:15:42.123Z',
  platform: 'python',
  level: 'warning',
  exception: {
    values: [
      {
        type: 'ValueError',
        value: 'bad literal',
        stacktrace: {
          frames: [
            { filename: '/srv/billing/src/billing/charge.py', function: 'charge', in_app: true },
          ],
        },
      },
    ],
  },
  tags: [['region', 'eu-west']],
}

describe('parseSentryEnvelope', () => {
  test('reads items framed by lines', () => {
    const envelope = parseSentryEnvelope(
      bytes(lines({ event_id: 'a1' }, { type: 'event' }, pythonWarning))
    )
    expect(envelope?.header.event_id).toBe('a1')
    expect(envelope?.items.map((item) => item.kind)).toEqual(['event'])
  })

  test('reads length-delimited items whose payload holds newlines and multi-byte characters', () => {
    const attachment = 'line one\ncafé ☕ 18,90 €\n'
    const event = JSON.stringify(pythonWarning)
    const text = [
      JSON.stringify({}),
      JSON.stringify({ type: 'attachment', length: Buffer.byteLength(attachment) }),
      attachment,
      JSON.stringify({ type: 'event', length: Buffer.byteLength(event) }),
      event,
      JSON.stringify({ type: 'client_report' }),
      JSON.stringify({ discarded_events: [] }),
    ].join('\n')
    expect(parseSentryEnvelope(bytes(text))?.items.map((item) => item.kind)).toEqual(['event'])
  })

  test('keeps events and transactions in order and skips other item types', () => {
    const envelope = parseSentryEnvelope(
      bytes(
        lines(
          {},
          { type: 'session' },
          { sid: 'x' },
          { type: 'transaction' },
          { transaction: 'GET /' },
          { type: 'event' },
          pythonWarning
        )
      )
    )
    expect(envelope?.items.map((item) => item.kind)).toEqual(['transaction', 'event'])
  })

  test('refuses what is not an envelope', () => {
    expect(parseSentryEnvelope(bytes('this is not an envelope'))).toBeUndefined()
    expect(parseSentryEnvelope(bytes(lines({}, { type: 'event' }, '{not json')))).toBeUndefined()
    expect(parseSentryEnvelope(bytes(lines({}, { length: 3 }, 'abc')))).toBeUndefined()
    expect(
      parseSentryEnvelope(bytes(lines({}, { type: 'event', length: 999 }, '{}')))
    ).toBeUndefined()
  })

  test('refuses an item whose bytes are not UTF-8', () => {
    const head = bytes(
      `${JSON.stringify({})}\n${JSON.stringify({ type: 'event' })}\n{"message":"caf`
    )
    const tail = bytes('"}')
    const broken = new Uint8Array([...head, 0xff, ...tail])
    expect(parseSentryEnvelope(broken)).toBeUndefined()
  })

  test('refuses a second event or a second transaction, as the protocol does', () => {
    const twoEvents = lines({}, { type: 'event' }, pythonWarning, { type: 'event' }, pythonWarning)
    expect(parseSentryEnvelope(bytes(twoEvents))).toBeUndefined()
    const twoTransactions = lines(
      {},
      { type: 'transaction' },
      { transaction: 'GET /' },
      { type: 'transaction' },
      { transaction: 'GET /' }
    )
    expect(parseSentryEnvelope(bytes(twoTransactions))).toBeUndefined()
  })

  test('bounds what one envelope can hold, however it is shaped', () => {
    // A thousand skipped items are read; one more refuses the envelope.
    const report = [JSON.stringify({ type: 'client_report' }), '{}']
    const items = (count: number) => Array.from({ length: count }, () => report).flat()
    expect(parseSentryEnvelope(bytes(lines({}, ...items(1000))))?.items).toEqual([])
    expect(parseSentryEnvelope(bytes(lines({}, ...items(1001))))).toBeUndefined()
    // Millions of blank lines are walked without exhausting the stack.
    expect(parseSentryEnvelope(bytes(`{}\n${'\n'.repeat(5_000_000)}`))?.items).toEqual([])
  })

  test('an envelope with only a header has no items', () => {
    expect(parseSentryEnvelope(bytes('{}\n'))?.items).toEqual([])
  })
})

describe('relativeFrameFilename', () => {
  test('cuts an application path to src/ and a dependency path to node_modules/', () => {
    expect(relativeFrameFilename('/srv/billing/src/billing/charge.py')).toBe(
      'src/billing/charge.py'
    )
    expect(relativeFrameFilename('file:///app/src/index.ts')).toBe('src/index.ts')
    expect(relativeFrameFilename('/home/u/app/node_modules/hono/dist/compose.js')).toBe(
      'node_modules/hono/dist/compose.js'
    )
    expect(relativeFrameFilename('native')).toBe('native')
  })
})

describe('normaliseSentryEvent', () => {
  test("normalises another SDK's shapes", () => {
    const decoded = parseSentryEnvelope(bytes(lines({}, { type: 'event' }, pythonWarning)))
    const item = decoded?.items[0]
    if (item?.kind !== 'event') throw new Error('expected an event')
    const event = normaliseSentryEvent(item.payload, NOW.getTime())
    expect(event.kind).toBe('event')
    expect(event.level).toBe('warning')
    expect(event.timestamp).toBe('2026-10-09T08:15:42.123Z')
    expect(event.title).toBe('ValueError: bad literal')
    expect(event.tags).toEqual({ region: 'eu-west' })
    expect(event.exception[0]?.frames[0]?.filename).toBe('src/billing/charge.py')
    expect(event.culprit).toBe('src/billing/charge.py in charge')
  })

  test('reads a bare exception list, epoch seconds and a message event', () => {
    const event = normaliseSentryEvent(
      { timestamp: 1_791_533_742.5, exception: [{ type: 'TypeError', value: 'x' }] },
      NOW.getTime()
    )
    expect(event.timestamp).toBe('2026-10-09T08:15:42.500Z')
    expect(event.level).toBe('error')
    expect(event.title).toBe('TypeError: x')
    const message = normaliseSentryEvent(
      { logentry: { formatted: 'Disk almost full' } },
      NOW.getTime()
    )
    expect(message.title).toBe('Disk almost full')
    expect(message.exception).toEqual([])
    expect(message.timestamp).toBe(NOW.toISOString())
  })

  test('titles by the outermost (last) exception of the chain', () => {
    const event = normaliseSentryEvent(
      {
        exception: {
          values: [
            { type: 'DriverError', value: 'relation missing' },
            { type: 'Error', value: 'Test error' },
          ],
        },
      },
      NOW.getTime()
    )
    expect(event.title).toBe('Error: Test error')
  })
})

describe('normaliseSentryTransaction', () => {
  test('reads name, root context, status tag, duration and query count', () => {
    const tx = normaliseSentryTransaction(
      {
        transaction: 'POST /checkout',
        start_timestamp: 1_791_533_742.1,
        timestamp: 1_791_533_742.284,
        contexts: {
          trace: {
            trace_id: 't'.repeat(32),
            span_id: 's'.repeat(16),
            op: 'http.server',
            status: 'ok',
          },
        },
        spans: [
          {
            span_id: 'b7',
            op: 'db.query',
            start_timestamp: 1_791_533_742.12,
            timestamp: 1_791_533_742.2,
          },
        ],
        tags: { 'http.status_code': '201' },
        measurements: { 'db.queries': { value: 4 } },
      },
      NOW.getTime()
    )
    expect(tx.name).toBe('POST /checkout')
    expect(tx.op).toBe('http.server')
    expect(tx.http_status).toBe(201)
    expect(tx.db_queries).toBe(4)
    expect(tx.duration_ms).toBeCloseTo(184, 0)
    expect(tx.start).toBe('2026-10-09T08:15:42.100Z')
    expect(tx.spans[0]?.duration_ms).toBeCloseTo(80, 0)
  })

  test('dates a transaction without timestamps at the time it arrived', () => {
    const tx = normaliseSentryItem({ kind: 'transaction', payload: {} }, NOW.getTime())
    expect(tx).toMatchObject({ kind: 'transaction', start: NOW.toISOString(), duration_ms: 0 })
  })
})
