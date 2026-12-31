/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FORMAT_CONSTRAINED_FIELD_TYPES,
  findColumnFormatViolations,
  isWellFormedUrl,
} from './column-formats-validation'

const fields = [
  { name: 'name', type: 'single-line-text' },
  { name: 'email', type: 'email' },
  { name: 'website', type: 'url' },
] as const

describe('isWellFormedUrl', () => {
  test('accepts absolute URLs carrying a scheme', () => {
    expect(isWellFormedUrl('https://example.com')).toBe(true)
    expect(isWellFormedUrl('http://example.com/page?q=1#frag')).toBe(true)
  })

  test('rejects scheme-less input — the deliberate strictness', () => {
    // A scheme-less value renders as a RELATIVE href and navigates wrong.
    expect(isWellFormedUrl('example.com')).toBe(false)
    expect(isWellFormedUrl('www.example.com/path')).toBe(false)
  })

  test('rejects the values the records-API specs assert against', () => {
    expect(isWellFormedUrl('not-a-valid-url')).toBe(false)
    expect(isWellFormedUrl('also not a valid url')).toBe(false)
    expect(isWellFormedUrl('definitely not a url')).toBe(false)
  })
})

describe('isWellFormedUrl — only web addresses', () => {
  test('refuses every scheme that is not http or https', () => {
    expect(isWellFormedUrl('javascript:alert(document.domain)')).toBe(false)
    expect(isWellFormedUrl('JavaScript:alert(1)')).toBe(false)
    expect(isWellFormedUrl('data:text/html,<p>x</p>')).toBe(false)
    expect(isWellFormedUrl('vbscript:msgbox(1)')).toBe(false)
    expect(isWellFormedUrl('mailto:orders@example.com')).toBe(false)
    expect(isWellFormedUrl('ftp://files.example.com/a.pdf')).toBe(false)
  })

  test('refuses an address carrying a user name or password', () => {
    expect(isWellFormedUrl('https://buyer:secret@example.com/')).toBe(false)
    expect(isWellFormedUrl('https://buyer@example.com/')).toBe(false)
  })

  test('refuses a same-site path, a protocol-relative and an authority-less address', () => {
    expect(isWellFormedUrl('/pricing')).toBe(false)
    expect(isWellFormedUrl('//example.com/x')).toBe(false)
    expect(isWellFormedUrl('https:example.com')).toBe(false)
    expect(isWellFormedUrl(' https://example.com')).toBe(false)
  })

  test('accepts a web address whatever the case of its scheme', () => {
    expect(isWellFormedUrl('HTTP://Moulin.example/Tarifs')).toBe(true)
    expect(isWellFormedUrl('Https://example.com')).toBe(true)
  })
})

describe('findColumnFormatViolations', () => {
  test('flags a malformed email', () => {
    expect(findColumnFormatViolations(fields, { email: 'not-an-email' })).toEqual([
      { field: 'email', type: 'email' },
    ])
  })

  test('flags a malformed url', () => {
    expect(findColumnFormatViolations(fields, { website: 'definitely not a url' })).toEqual([
      { field: 'website', type: 'url' },
    ])
  })

  test('accepts well-formed values of both types', () => {
    expect(
      findColumnFormatViolations(fields, {
        email: 'john.doe@example.com',
        website: 'https://example.com',
      })
    ).toEqual([])
  })

  test('reports EVERY offender in table field-declaration order', () => {
    expect(
      findColumnFormatViolations(fields, { email: 'bad', website: 'also bad', name: 'ok' })
    ).toEqual([
      { field: 'email', type: 'email' },
      { field: 'website', type: 'url' },
    ])
  })

  test('inspects a malformed value declared AFTER a valid one', () => {
    // A valid field declared first must not stop the scan.
    expect(
      findColumnFormatViolations(fields, { email: 'ok@example.com', website: 'broken' })
    ).toEqual([{ field: 'website', type: 'url' }])
  })

  test('ignores columns ABSENT from the payload — keeps partial updates safe', () => {
    // A row holding a legacy malformed address must stay editable via a write
    // that never mentions that column.
    expect(findColumnFormatViolations(fields, { name: 'Only the name' })).toEqual([])
  })

  test('treats undefined / null / empty string as no value supplied', () => {
    expect(findColumnFormatViolations(fields, { email: undefined })).toEqual([])
    expect(findColumnFormatViolations(fields, { email: null })).toEqual([])
    expect(findColumnFormatViolations(fields, { email: '', website: '' })).toEqual([])
  })

  test('flags a non-string value', () => {
    expect(findColumnFormatViolations(fields, { email: 42 })).toEqual([
      { field: 'email', type: 'email' },
    ])
  })

  test('flags whitespace-only as malformed rather than silently storing it', () => {
    expect(findColumnFormatViolations(fields, { website: '   ' })).toEqual([
      { field: 'website', type: 'url' },
    ])
  })

  test('ignores unconstrained column types', () => {
    expect(findColumnFormatViolations(fields, { name: 'not an email, does not matter' })).toEqual(
      []
    )
  })

  test('returns empty for a table declaring no constrained columns', () => {
    expect(
      findColumnFormatViolations([{ name: 'title', type: 'single-line-text' }], { title: 'x' })
    ).toEqual([])
  })

  test('exposes exactly the two constrained types', () => {
    expect(FORMAT_CONSTRAINED_FIELD_TYPES).toEqual(['email', 'url'])
  })
})
