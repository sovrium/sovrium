/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSegment, parseUrl } from './parse-url'

describe('parseUrl', () => {
  test('reads an absolute URL', () => {
    const url = parseUrl('https://user@a.example:8443/path?q=1#h')
    expect(url?.host).toBe('a.example:8443')
    expect(url?.pathname).toBe('/path')
    expect(url?.searchParams.get('q')).toBe('1')
  })

  test('returns a URL instance, as new URL does', () => {
    expect(parseUrl('mailto:a@b.example')).toBeInstanceOf(URL)
  })

  test('reads text that is not a URL as undefined, never throwing', () => {
    expect(parseUrl('not a url')).toBeUndefined()
    expect(parseUrl('')).toBeUndefined()
    expect(parseUrl('/relative/only')).toBeUndefined()
    expect(parseUrl('http://')).toBeUndefined()
  })

  test('resolves a relative reference against a base string or URL', () => {
    expect(parseUrl('/x?y=1', 'https://a.example/page')?.href).toBe('https://a.example/x?y=1')
    expect(parseUrl('../up', new URL('https://a.example/a/b/c'))?.href).toBe(
      'https://a.example/a/up'
    )
  })

  test('ignores the base for an absolute URL, as new URL does', () => {
    expect(parseUrl('https://b.example/', 'https://a.example/')?.host).toBe('b.example')
  })

  test('reads an invalid base as undefined', () => {
    expect(parseUrl('/x', 'not a base')).toBeUndefined()
  })

  test('agrees with new URL on what parses', () => {
    const inputs = ['https://a.example', 'javascript:alert(1)', 'http://[::1]:80/', 'a b://x', '']
    inputs.forEach((input) => {
      expect(parseUrl(input)?.href).toBe(URL.canParse(input) ? new URL(input).href : undefined)
    })
  })
})

describe('decodeSegment', () => {
  test('decodes a percent-encoded segment', () => {
    expect(decodeSegment('devis%202026.pdf')).toBe('devis 2026.pdf')
    expect(decodeSegment('enduser%40example.com')).toBe('enduser@example.com')
  })

  test('keeps a segment with a broken escape as written', () => {
    expect(decodeSegment('devis%E0%A4%A.pdf')).toBe('devis%E0%A4%A.pdf')
    expect(decodeSegment('100%')).toBe('100%')
  })

  test('returns a segment without an escape unchanged', () => {
    expect(decodeSegment('plain-segment')).toBe('plain-segment')
    expect(decodeSegment('')).toBe('')
  })
})
