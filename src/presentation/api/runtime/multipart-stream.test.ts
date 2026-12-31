/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  createMultipartParser,
  multipartBoundaryOf,
  type MultipartEvent,
  type MultipartMalformed,
} from '@/presentation/api/runtime/multipart-stream'

const BOUNDARY = '----sovrium-test-boundary'

const body = (parts: readonly string[], file: Uint8Array, trailing = true): Uint8Array => {
  const head = parts.join('')
  const fileHead = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="scan.pdf"\r\nContent-Type: application/pdf\r\n\r\n`
  const tail = trailing ? `\r\n--${BOUNDARY}--\r\n` : ''
  return Buffer.concat([Buffer.from(head + fileHead), file, Buffer.from(tail)])
}

const field = (name: string, value: string): string =>
  `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`

/** Parse `bytes` fed in slices of `size`: the events in order, the file's bytes joined. */
const parse = (bytes: Uint8Array, size: number) => {
  const parser = createMultipartParser(BOUNDARY)
  const slices = Array.from({ length: Math.ceil(bytes.length / size) }, (_, index) =>
    bytes.subarray(index * size, (index + 1) * size)
  )
  const outcomes = slices.map((slice) => parser.feed(slice))
  const failure = outcomes.find((outcome): outcome is MultipartMalformed => 'kind' in outcome)
  const events = outcomes.flatMap((outcome) =>
    'kind' in outcome ? [] : (outcome as readonly MultipartEvent[])
  )
  const fileBytes = Buffer.concat(
    events.flatMap((event) => (event.kind === 'file-data' ? [event.bytes] : []))
  )
  return { failure, events, fileBytes, end: parser.end() }
}

const counting = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, index) => (index * 31 + 7) % 251)

describe('multipartBoundaryOf', () => {
  test('reads the boundary of a multipart form, quoted or not', () => {
    expect(multipartBoundaryOf(`multipart/form-data; boundary=${BOUNDARY}`)).toBe(BOUNDARY)
    expect(multipartBoundaryOf('Multipart/Form-Data; charset=utf-8; boundary="a b"')).toBe('a b')
  })

  test('names none for another type, or a boundary RFC 2046 refuses', () => {
    expect(multipartBoundaryOf('application/json')).toBeUndefined()
    expect(multipartBoundaryOf('multipart/form-data')).toBeUndefined()
    expect(multipartBoundaryOf(`multipart/form-data; boundary=${'x'.repeat(71)}`)).toBeUndefined()
    expect(multipartBoundaryOf(undefined)).toBeUndefined()
  })
})

describe('createMultipartParser', () => {
  test('reads a long answer whole, fed one byte at a time', () => {
    const answer = 'Dredging log of the east basin. '.repeat(2000)
    const { events, end } = parse(body([field('note', answer)], new Uint8Array(0)), 1)
    expect(end).toBeUndefined()
    expect(events[0]).toEqual({ kind: 'field', name: 'note', value: answer })
  })

  const file = counting(200_000)
  const bytes = body([field('path', 'leases/scan.pdf')], file)

  test.each([1, 7, 64, 4096, 65_536, 1_000_000])(
    'reads every field and the file whole, fed in slices of %i bytes',
    (size) => {
      const { failure, events, fileBytes, end } = parse(bytes, size)
      expect(failure).toBeUndefined()
      expect(end).toBeUndefined()
      expect(events.filter((event) => event.kind !== 'file-data')).toEqual([
        { kind: 'field', name: 'path', value: 'leases/scan.pdf' },
        {
          kind: 'file-start',
          name: 'file',
          filename: 'scan.pdf',
          contentType: 'application/pdf',
        },
        { kind: 'file-end' },
      ])
      expect(Buffer.compare(fileBytes, Buffer.from(file))).toBe(0)
    }
  )

  test('reads a field that comes after the file', () => {
    const after = Buffer.concat([
      body([], file, false),
      Buffer.from(`\r\n${field('path', 'after/scan.pdf')}--${BOUNDARY}--\r\n`),
    ])
    const { events, end } = parse(after, 1000)
    expect(end).toBeUndefined()
    expect(events.at(-1)).toEqual({ kind: 'field', name: 'path', value: 'after/scan.pdf' })
  })

  test('keeps a file whose bytes spell most of the delimiter', () => {
    const tricky = Buffer.from(`\r\n--${BOUNDARY.slice(0, -1)}X\r\n--`)
    const { fileBytes, end } = parse(body([], tricky), 3)
    expect(end).toBeUndefined()
    expect(Buffer.compare(fileBytes, tricky)).toBe(0)
  })

  test('holds back no more of the file than a delimiter could span', () => {
    const parser = createMultipartParser(BOUNDARY)
    const opening = parser.feed(body([], new Uint8Array(0), false))
    expect(Array.isArray(opening)).toBe(true)
    const slice = counting(100_000)
    const events = parser.feed(slice) as readonly MultipartEvent[]
    const handed = events.reduce(
      (sum, event) => sum + (event.kind === 'file-data' ? event.bytes.length : 0),
      0
    )
    expect(slice.length - handed).toBeLessThan(`\r\n--${BOUNDARY}`.length)
  })

  test('calls a body that stops before its last delimiter malformed', () => {
    const { end } = parse(body([], file, false), 4096)
    expect(end).toEqual({ kind: 'malformed', reason: 'the body ended before its last part' })
  })

  test('refuses a part with no form-data disposition', () => {
    const broken = Buffer.from(
      `--${BOUNDARY}\r\nContent-Type: text/plain\r\n\r\nx\r\n--${BOUNDARY}--`
    )
    expect(parse(broken, 64).failure?.kind).toBe('malformed')
  })

  test('reads as many fields as one slice completes in time with their number', () => {
    const count = 150_000
    const many = Buffer.from(
      `${Array.from({ length: count }, (_, at) => field(`f${at}`, 'x')).join('')}--${BOUNDARY}--\r\n`
    )
    const { events, end } = parse(many, many.length)
    expect(end).toBeUndefined()
    expect(events.length).toBe(count)
    expect(events.at(-1)).toEqual({ kind: 'field', name: `f${count - 1}`, value: 'x' })
  }, 20_000)

  test('reads a long value sent byte by byte in time with its size', () => {
    const value = 'n'.repeat(1024 * 1024)
    const long = Buffer.from(`${field('note', value)}--${BOUNDARY}--\r\n`)
    const parser = createMultipartParser(BOUNDARY, value.length)
    const events = Array.from(long, (_, at) => parser.feed(long.subarray(at, at + 1))).flat()
    expect(parser.end()).toBeUndefined()
    expect(events).toEqual([{ kind: 'field', name: 'note', value }])
  }, 20_000)

  test('marks a text field past the cap, which a reader of answers may raise', () => {
    const long = Buffer.from(`${field('note', 'n'.repeat(70 * 1024))}--${BOUNDARY}--\r\n`)
    expect(parse(long, 8192).failure).toMatchObject({ kind: 'malformed', fieldTooLong: true })
    const parser = createMultipartParser(BOUNDARY, 128 * 1024)
    const events = parser.feed(long)
    expect('kind' in events).toBe(false)
    expect(parser.end()).toBeUndefined()
  })
})
