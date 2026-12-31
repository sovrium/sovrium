/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeWebhookBody, readWebhookBody } from './webhook-body'

describe('decodeWebhookBody', () => {
  test('an empty body is no body, whatever its content type', () => {
    expect(decodeWebhookBody('', 'application/json')).toBeUndefined()
    expect(decodeWebhookBody('', 'text/plain')).toBeUndefined()
  })

  test('JSON, or no content type, is parsed; invalid JSON reads as no body', () => {
    expect(decodeWebhookBody('{"a":1}', 'application/json; charset=utf-8')).toEqual({ a: 1 })
    expect(decodeWebhookBody('{"a":1}', undefined)).toEqual({ a: 1 })
    expect(decodeWebhookBody('{"a":1}', 'application/vnd.api+json')).toEqual({ a: 1 })
    expect(decodeWebhookBody('not json', 'application/json')).toBeUndefined()
    expect(decodeWebhookBody('not json', undefined)).toBeUndefined()
  })

  test('a form-encoded body is its decoded fields, a repeated field the list of its values', () => {
    expect(decodeWebhookBody('id=tr_1', 'application/x-www-form-urlencoded')).toEqual({
      id: 'tr_1',
    })
    expect(
      decodeWebhookBody(
        'note=caf%C3%A9+cr%C3%A8me',
        'Application/X-WWW-Form-Urlencoded; charset=UTF-8'
      )
    ).toEqual({ note: 'café crème' })
    expect(
      decodeWebhookBody('tag=a&id=1&tag=b&tag=c', 'application/x-www-form-urlencoded')
    ).toEqual({ tag: ['a', 'b', 'c'], id: '1' })
  })

  test('a field named as something every object has is a field like any other', () => {
    const fields = decodeWebhookBody(
      '__proto__=a&constructor=b&toString=c&toString=d',
      'application/x-www-form-urlencoded'
    ) as Readonly<Record<string, unknown>>
    expect(Object.entries(fields)).toEqual([
      ['__proto__', 'a'],
      ['constructor', 'b'],
      ['toString', ['c', 'd']],
    ])
    expect(Object.getPrototypeOf(fields)).toBe(Object.prototype)
  })

  // Milliseconds when the work grows with the body, minutes when it grows with its square.
  test.each([
    ['130,000 fields', Array.from({ length: 130_000 }, (_, i) => `f${i}=`), 130_000],
    ['one field sent 600,000 times', Array.from({ length: 600_000 }, () => 'tag=a'), 1],
  ])(
    'reads %s in time with their number',
    (_, sent, names) => {
      const fields = decodeWebhookBody(sent.join('&'), 'application/x-www-form-urlencoded')
      expect(Object.keys(fields as object)).toHaveLength(names)
    },
    20_000
  )

  test('any other content type is parsed when JSON, else kept as its raw text', () => {
    expect(decodeWebhookBody('disk at 90%', 'text/plain')).toBe('disk at 90%')
    expect(decodeWebhookBody('<a>1</a>', 'application/xml')).toBe('<a>1</a>')
    expect(decodeWebhookBody('{"a":1}', 'text/plain')).toEqual({ a: 1 })
  })
})

const multipart = (parts: readonly string[], boundary = 'b-7f3a'): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(
    [...parts.flatMap((part) => [`--${boundary}`, part]), `--${boundary}--`, ''].join('\r\n')
  )

describe('readWebhookBody', () => {
  test('a multipart body is its text parts, a repeated part the list of its values', async () => {
    const bytes = multipart([
      'Content-Disposition: form-data; name="email"\r\n\r\nada@example.org',
      'Content-Disposition: form-data; name="tag"\r\n\r\na',
      'Content-Disposition: form-data; name="tag"\r\n\r\nb',
    ])
    const body = await readWebhookBody(
      bytes,
      new TextDecoder().decode(bytes),
      'multipart/form-data; boundary=b-7f3a'
    )
    expect(body).toEqual({ email: 'ada@example.org', tag: ['a', 'b'] })
  })

  test('a file part is its name, type and size in bytes, never its content', async () => {
    const prefix = new TextEncoder().encode(
      '--b-7f3a\r\nContent-Disposition: form-data; name="cv"; filename="cv.pdf"\r\n' +
        'Content-Type: application/pdf\r\n\r\n'
    )
    const file = new Uint8Array([0x25, 0x50, 0xff, 0xfe, 0x00, 0x80])
    const suffix = new TextEncoder().encode('\r\n--b-7f3a--\r\n')
    const bytes = new Uint8Array([...prefix, ...file, ...suffix])
    const body = await readWebhookBody(
      bytes,
      new TextDecoder().decode(bytes),
      'multipart/form-data; boundary=b-7f3a'
    )
    expect(body).toEqual({ cv: { name: 'cv.pdf', type: 'application/pdf', size: 6 } })
  })

  test('a multipart body that does not parse reads as its raw text', async () => {
    const bytes = new TextEncoder().encode('not multipart')
    expect(await readWebhookBody(bytes, 'not multipart', 'multipart/form-data')).toBe(
      'not multipart'
    )
  })

  test('every other body is decoded from its text, as before', async () => {
    const bytes = new TextEncoder().encode('{"a":1}')
    expect(await readWebhookBody(bytes, '{"a":1}', 'application/json')).toEqual({ a: 1 })
    expect(await readWebhookBody(new Uint8Array(), '', 'multipart/form-data')).toBeUndefined()
  })
})
