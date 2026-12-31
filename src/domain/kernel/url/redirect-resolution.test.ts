/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAnotherDocument, resolveRedirectAgainst } from './redirect-resolution'

describe('resolveRedirectAgainst', () => {
  const page = 'https://journal.example/posts/1/rename?tab=title'

  test('resolves a relative address against the posting page', () => {
    expect(resolveRedirectAgainst('preview', 'https://journal.example/posts/1/edit')).toBe(
      '/posts/1/preview'
    )
    expect(resolveRedirectAgainst('?saved=1', page)).toBe('/posts/1/rename?saved=1')
    expect(resolveRedirectAgainst('#comments', page)).toBe('/posts/1/rename?tab=title#comments')
    expect(resolveRedirectAgainst('../2', page)).toBe('/posts/2')
  })

  test('refuses every address when the site origin does not parse', () => {
    expect(resolveRedirectAgainst('/posts', page, 'not an origin')).toBeUndefined()
  })

  test('keeps an absolute path as it is', () => {
    expect(resolveRedirectAgainst('/posts', page)).toBe('/posts')
  })

  test('reads only the path of the page, never its origin', () => {
    expect(resolveRedirectAgainst('preview', 'https://elsewhere.example/a/b')).toBe('/a/preview')
    expect(resolveRedirectAgainst('preview', undefined)).toBe('/preview')
  })

  test('refuses an address that leaves the site', () => {
    expect(resolveRedirectAgainst('https://elsewhere.example/x', page)).toBeUndefined()
    expect(resolveRedirectAgainst('//elsewhere.example/x', page)).toBeUndefined()
    expect(resolveRedirectAgainst('/\\elsewhere.example', page)).toBeUndefined()
    expect(resolveRedirectAgainst('javascript:alert(1)', page)).toBeUndefined()
  })

  test('refuses what is not an address', () => {
    expect(resolveRedirectAgainst(undefined, page)).toBeUndefined()
    expect(resolveRedirectAgainst('', page)).toBeUndefined()
    expect(resolveRedirectAgainst(42, page)).toBeUndefined()
  })

  test('refuses every escape shape, relative or not', () => {
    const escapes = [
      '\\\\elsewhere.example/x',
      '\\/elsewhere.example',
      '/\t/elsewhere.example',
      '\t//elsewhere.example',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http:elsewhere.example',
      'HTTPS://elsewhere.example',
      '/..//elsewhere.example',
      'https://user:pw@elsewhere.example/',
    ]
    for (const escape of escapes) {
      expect(resolveRedirectAgainst(escape, page), escape).toBeUndefined()
      expect(
        resolveRedirectAgainst(escape, page, 'https://journal.example'),
        escape
      ).toBeUndefined()
    }
  })

  test('keeps percent-encoded slashes and parent segments on the site', () => {
    expect(resolveRedirectAgainst('%2F%2Felsewhere.example', page)).toBe(
      '/posts/1/%2F%2Felsewhere.example'
    )
    expect(resolveRedirectAgainst('../../../../../x', page)).toBe('/x')
    expect(resolveRedirectAgainst('.//..//elsewhere.example', page)).toBe(
      '/posts/1//elsewhere.example'
    )
  })

  test('a page whose path starts with two slashes cannot lend its first segment as a host', () => {
    expect(resolveRedirectAgainst('preview', 'https://journal.example//elsewhere.example/a')).toBe(
      undefined
    )
  })

  test('an address in full on the known site origin is its path, and only then', () => {
    const origin = 'https://journal.example'
    expect(resolveRedirectAgainst('https://journal.example/invoices/7', page, origin)).toBe(
      '/invoices/7'
    )
    expect(resolveRedirectAgainst('https://journal.example/invoices/7', page)).toBeUndefined()
    expect(resolveRedirectAgainst('https://journal.example.evil/x', page, origin)).toBeUndefined()
    expect(resolveRedirectAgainst('http://journal.example/x', page, origin)).toBeUndefined()
    expect(resolveRedirectAgainst('https://u@journal.example/x', page, origin)).toBeUndefined()
    expect(resolveRedirectAgainst('preview', page, origin)).toBe('/posts/1/preview')
  })
})

describe('isAnotherDocument', () => {
  test('a different path or query is another document; a fragment is not', () => {
    const here = 'https://journal.example/posts?page=2#top'
    expect(isAnotherDocument('/posts?page=3', here)).toBe(true)
    expect(isAnotherDocument('/posts/1', here)).toBe(true)
    expect(isAnotherDocument('/posts?page=2#comments', here)).toBe(false)
    expect(isAnotherDocument('/posts?page=2', here)).toBe(false)
  })
})
