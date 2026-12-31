/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { redactSecretPath } from './secret-path-redaction'

describe('redactSecretPath', () => {
  test('replaces a calendar feed token with the route template', () => {
    expect(redactSecretPath(`/api/tables/meetings/calendar-feed/${'a'.repeat(64)}.ics`)).toBe(
      '/api/tables/meetings/calendar-feed/:token.ics'
    )
  })

  test('redacts inside a whole URL and keeps the query', () => {
    expect(redactSecretPath('http://h:1/api/tables/t/calendar-feed/abc.ics?x=1')).toBe(
      'http://h:1/api/tables/t/calendar-feed/:token.ics?x=1'
    )
  })

  test('redacts a token whatever its spelling: letter case, an encoded dot, no extension', () => {
    const token = 'b'.repeat(64)
    expect(redactSecretPath(`/API/Tables/t/Calendar-Feed/${token}.ICS`)).toBe(
      '/API/Tables/t/Calendar-Feed/:token.ics'
    )
    expect(redactSecretPath(`/api/tables/t/calendar-feed/${token}%2Eics`)).toBe(
      '/api/tables/t/calendar-feed/:token.ics'
    )
    expect(redactSecretPath(`/api/tables/t/calendar-feed/${token}`)).toBe(
      '/api/tables/t/calendar-feed/:token'
    )
    expect(redactSecretPath(`/api/tables/t/calendar-feed/${token}.ics/`)).toBe(
      '/api/tables/t/calendar-feed/:token.ics/'
    )
    expect(redactSecretPath(`/api/tables/t/calendar-feed/${token}.ics#x`)).toBe(
      '/api/tables/t/calendar-feed/:token.ics#x'
    )
  })

  test('replaces a signature delivery token with the route template', () => {
    expect(redactSecretPath(`/api/signatures/deliveries/${'A_-9'.repeat(10)}abc/signed.pdf`)).toBe(
      '/api/signatures/deliveries/:token/signed.pdf'
    )
  })

  test('redacts every token of a string that names several', () => {
    const line = `GET /api/tables/a/calendar-feed/one.ics then /api/tables/b/calendar-feed/two.ics`
    expect(redactSecretPath(line)).toBe(
      'GET /api/tables/a/calendar-feed/:token.ics then /api/tables/b/calendar-feed/:token.ics'
    )
  })

  test('leaves the token routes and every other path alone', () => {
    expect(redactSecretPath('/api/tables/t/calendar-feed/token?x=1')).toBe(
      '/api/tables/t/calendar-feed/token?x=1'
    )
    expect(redactSecretPath('/api/tables/t/calendar-feed/token')).toBe(
      '/api/tables/t/calendar-feed/token'
    )
    expect(redactSecretPath('/api/tables/t/records/1')).toBe('/api/tables/t/records/1')
  })
})

describe('view feed key', () => {
  const key = 'k3y-for-the-registrations-feed-2026-11-11'

  test('the key of a feed address is written [redacted], in either format', () => {
    for (const format of ['csv', 'xlsx', 'CSV']) {
      const url = `https://app.example/api/tables/t/views/v/feed.${format}?key=${key}`
      expect(redactSecretPath(url)).toBe(
        `https://app.example/api/tables/t/views/v/feed.${format}?key=[redacted]`
      )
    }
  })

  test('the key is redacted wherever it sits in the query, the other parameters kept', () => {
    expect(redactSecretPath(`/api/tables/t/views/v/feed.csv?x=1&key=${key}&y=2`)).toBe(
      '/api/tables/t/views/v/feed.csv?x=1&key=[redacted]&y=2'
    )
  })

  test('a key parameter on any other address is left as written', () => {
    expect(redactSecretPath('/api/tables/t/records?key=abc')).toBe('/api/tables/t/records?key=abc')
  })
})
