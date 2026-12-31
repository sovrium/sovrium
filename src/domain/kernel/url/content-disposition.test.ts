/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildContentDisposition } from './content-disposition'

describe('buildContentDisposition', () => {
  test('a plain ASCII name keeps the simple quoted form', () => {
    expect(buildContentDisposition('report.pdf')).toBe('attachment; filename="report.pdf"')
    expect(buildContentDisposition('photo.png', 'inline')).toBe('inline; filename="photo.png"')
  })

  test('a name holding a quote cannot end the quoted string early', () => {
    const header = buildContentDisposition('a".html; filename="evil.html')
    expect(header).toBe(
      `attachment; filename="a\\".html; filename=\\"evil.html"; filename*=UTF-8''a%22.html%3B%20filename%3D%22evil.html`
    )
  })

  test('a backslash is escaped in the fallback and percent-encoded in the exact name', () => {
    expect(buildContentDisposition('a\\b.txt')).toBe(
      `attachment; filename="a\\\\b.txt"; filename*=UTF-8''a%5Cb.txt`
    )
  })

  test('a semicolon alone needs no escaping inside the quoted string', () => {
    expect(buildContentDisposition('a;b.txt')).toBe('attachment; filename="a;b.txt"')
  })

  test('a non-ASCII name gets an ASCII fallback plus the exact RFC 5987 name', () => {
    expect(buildContentDisposition('résumé (1).pdf')).toBe(
      `attachment; filename="r_sum_ (1).pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%281%29.pdf`
    )
  })

  test('CR, LF and other control characters are dropped, so no header can be injected', () => {
    const header = buildContentDisposition('a\r\nSet-Cookie: x=1\t.txt')
    expect(header).toBe('attachment; filename="aSet-Cookie: x=1.txt"')
    expect(header).not.toMatch(/[\r\n]/u)
    expect(() => new Headers({ 'Content-Disposition': header })).not.toThrow()
  })

  test('every output is a legal header value', () => {
    for (const name of ['"', '\\', 'é', '日本語.txt', "it's*.txt", '\u0000x']) {
      expect(
        () => new Headers({ 'Content-Disposition': buildContentDisposition(name) })
      ).not.toThrow()
    }
  })
})
