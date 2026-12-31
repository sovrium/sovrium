/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toSafeAssetUrl } from './asset-url-safety'
import { toSafeRedirectPath } from './redirect-safety'

/** True when `value` holds a quote, angle bracket, space or ASCII control character. */
const hasRawUnsafeCharacter = (value: string): boolean =>
  [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code <= 0x20 || code === 0x7f || char === '"' || char === '<' || char === '>'
  })

describe('toSafeAssetUrl', () => {
  describe('accepts absolute http(s) URLs, serialised by the parser', () => {
    test.each([
      ['https://cdn.example.com/a.png', 'https://cdn.example.com/a.png'],
      ['http://example.com', 'http://example.com/'],
      ['https://Example.COM/Pic.PNG', 'https://example.com/Pic.PNG'],
      ['https://example.com:8443/a?w=64#x', 'https://example.com:8443/a?w=64#x'],
      ['https://example.com/a b.png', 'https://example.com/a%20b.png'],
    ])('%j becomes %j', (input, expected) => {
      expect(toSafeAssetUrl(input)).toBe(expected)
    })
  })

  describe('accepts same-origin paths through the canonical redirect check', () => {
    test.each(['/', '/avatars/42.png', '/api/buckets/a/files/x.png?w=64', '/café.png'])(
      '%j matches toSafeRedirectPath',
      (value) => {
        expect(toSafeAssetUrl(value)).toBeDefined()
        expect(toSafeAssetUrl(value)).toBe(toSafeRedirectPath(value))
      }
    )
  })

  describe('rejects every other scheme', () => {
    test.each([
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:image/png;base64,iVBORw0KGgo=',
      'data:text/html,<script>alert(1)</script>',
      'blob:https://example.com/0f2c',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://example.com/a.png',
      'mailto:a@b.example',
      // Scheme present but no `//` authority: the parser would guess a host.
      'https:evil.example',
      'https:/evil.example',
    ])('rejects %j', (value) => {
      expect(toSafeAssetUrl(value)).toBeUndefined()
    })
  })

  describe('rejects forms that escape or hide the origin', () => {
    test.each([
      '//evil.example/a.png',
      String.raw`/\evil.example/a.png`,
      '/\t/evil.example',
      '/.//evil.example/a.png',
      '/%2e//evil.example/a.png',
      'https://user:pass@example.com/a.png',
      'https://user@example.com/a.png',
      'https://',
    ])('rejects %j', (value) => {
      expect(toSafeAssetUrl(value)).toBeUndefined()
    })
  })

  describe('rejects relative, whitespace-led, empty and non-string input', () => {
    test.each([
      ['relative', 'avatars/42.png'],
      ['dot-relative', './a.png'],
      ['unresolved session token', '$session.image'],
      ['leading space', ' https://example.com/a.png'],
      ['leading tab', '\thttps://example.com/a.png'],
      ['leading space before a path', ' /a.png'],
      ['empty', ''],
      ['undefined', undefined],
      ['null', null],
      ['number', 42],
      ['array', ['https://example.com/a.png']],
    ])('rejects %s', (_label, value) => {
      expect(toSafeAssetUrl(value)).toBeUndefined()
    })
  })

  test('never hands back a quote, angle bracket, space or control character', () => {
    const hostile = [
      'https://example.com/"><script>alert(1)</script>',
      'https://example.com/a?q="<b>"',
      'https://example.com/a#"<b> c"',
      '/"><img src=x>',
    ]
    // Positive control: the detector itself sees the raw characters.
    expect(hostile.every(hasRawUnsafeCharacter)).toBe(true)
    for (const value of hostile) {
      const url = toSafeAssetUrl(value)
      expect(url).toBeDefined()
      expect(hasRawUnsafeCharacter(url ?? '')).toBe(false)
    }
  })
})
