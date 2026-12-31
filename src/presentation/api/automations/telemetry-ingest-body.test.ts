/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { gzipSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { readAtMost } from '@/presentation/api/runtime/request-body'
import {
  decodeIngestBytes,
  readIngestBody,
  readOtlpLogsPayload,
  readSentryPayload,
} from './telemetry-ingest-body'

const MiB = 1024 * 1024

/** A stream of `count` chunks of `size` bytes, counting how many were pulled. */
const chunked = (count: number, size: number) => {
  const pulled = { count: 0 }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled.count === count) {
        controller.close()
        return
      }
      pulled.count += 1
      controller.enqueue(new Uint8Array(size))
    },
  })
  return { stream, pulled }
}

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Request('http://localhost/v1/logs', { method: 'POST', body, headers })

describe('decodeIngestBytes', () => {
  test('refuses a gzip bomb at the limit instead of inflating it', () => {
    // 64 MiB of zeros compresses to about 64 KiB.
    const bomb = gzipSync(new Uint8Array(64 * MiB))
    expect(bomb.byteLength).toBeLessThan(MiB)
    expect(decodeIngestBytes(bomb, 'gzip', 25 * MiB)).toEqual({ refusal: 'too-large' })
  })

  test('decodes a body within the limit, and refuses one that does not decompress', () => {
    const text = new TextEncoder().encode('{"resourceLogs":[]}')
    expect(decodeIngestBytes(gzipSync(text), 'gzip', MiB)).toEqual({ bytes: text })
    expect(decodeIngestBytes(text, '', MiB)).toEqual({ bytes: text })
    expect(decodeIngestBytes(text, 'gzip', MiB)).toEqual({ refusal: 'malformed' })
  })
})

describe('readAtMost', () => {
  test('stops reading a body without a length as soon as it passes the limit', async () => {
    const { stream, pulled } = chunked(1000, 64 * 1024)
    expect(await readAtMost(stream, MiB)).toBeUndefined()
    // 16 chunks of 64 KiB fill 1 MiB; the 17th crosses it. Nothing more is pulled.
    expect(pulled.count).toBeLessThan(20)
  })

  test('answers every byte of a body within the limit', async () => {
    const { stream } = chunked(4, 1024)
    expect((await readAtMost(stream, MiB))?.byteLength).toBe(4096)
    expect(await readAtMost(null, MiB)).toEqual(new Uint8Array(0))
  })
})

describe('readIngestBody', () => {
  test('refuses an encoding it does not decode, and a declared length over the limit', async () => {
    expect(await readIngestBody(post('{}', { 'content-encoding': 'br' }), MiB)).toEqual({
      refusal: 'unsupported-encoding',
    })
    expect(await readIngestBody(post('{}', { 'content-length': String(2 * MiB) }), MiB)).toEqual({
      refusal: 'too-large',
    })
  })

  test('refuses a streamed body over the limit whatever it declares', async () => {
    const { stream } = chunked(100, 64 * 1024)
    expect(await readIngestBody(post(stream), MiB)).toEqual({ refusal: 'too-large' })
  })
})

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const sparse = (count: number): string => `[${Array(count).fill('{"999":0}').join(',')}]`

const envelope = (event: string, attachment = ''): Uint8Array =>
  bytes(`{"event_id":"a1"}\n${attachment}{"type":"event"}\n{"event_id":"a1","extra":${event}}\n`)

describe('what a decoded body holds', () => {
  test('a log request and an envelope are read as their protocol has them', () => {
    expect(readOtlpLogsPayload(bytes('{"resourceLogs":[]}'))).toEqual({
      payload: { resourceLogs: [] },
    })
    const read = readSentryPayload(envelope('{"999":0}'))
    expect('payload' in read && read.payload.items.map(({ kind }) => kind)).toEqual(['event'])
  })

  test('what is not of the protocol is malformed', () => {
    expect(readOtlpLogsPayload(bytes('logs'))).toEqual({ refusal: 'malformed' })
    expect(readSentryPayload(bytes('envelope'))).toEqual({ refusal: 'malformed' })
  })

  test('objects leaving out too many numbers are too large, before they are parsed', () => {
    expect(readOtlpLogsPayload(bytes(sparse(2100)))).toEqual({ refusal: 'too-large' })
    expect(readSentryPayload(envelope(sparse(2100)))).toEqual({ refusal: 'too-large' })
    expect('payload' in readSentryPayload(envelope(sparse(2099)))).toBe(true)
  })

  test('the texts of one envelope add up, and an attachment is never counted', () => {
    const half = sparse(2200)
    const two = `{"event_id":"a1","extra":${half}}\n{"type":"event"}\n{"event_id":"a1","extra":${half}}\n`
    expect(readSentryPayload(bytes(two))).toEqual({ refusal: 'too-large' })
    const file = `"${sparse(4300)}`
    const attached = `{"type":"attachment","length":${String(file.length)}}\n${file}\n`
    expect('payload' in readSentryPayload(envelope('{"a":1}', attached))).toBe(true)
    expect(readSentryPayload(envelope(sparse(2100), attached))).toEqual({ refusal: 'too-large' })
  })
})
