/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readPageBytes } from './page-read-service'

const utf8 = (text: string) => new TextEncoder().encode(text)
const latin1 = (text: string) => Uint8Array.from(text, (character) => character.charCodeAt(0))

describe('readPageBytes', () => {
  test('reads html, xhtml and plain text', () => {
    expect(readPageBytes(utf8('<p>a</p>'), 'text/html; charset=utf-8')).toEqual({
      ok: true,
      title: '',
      text: 'a',
    })
    expect(readPageBytes(utf8('<p>a</p>'), 'application/xhtml+xml').ok).toBe(true)
    expect(readPageBytes(utf8('a  b\n c'), 'text/plain')).toEqual({
      ok: true,
      title: '',
      text: 'a  b\n c',
    })
  })

  test('refuses another type, naming it', () => {
    const result = readPageBytes(utf8('%PDF'), 'application/pdf')
    expect(result.ok ? '' : result.reason).toContain('application/pdf')
  })

  test('refuses a type it cannot show without naming it', () => {
    const result = readPageBytes(utf8('x'), `text/<script>${'x'.repeat(500)}`)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toContain('an unreadable type')
    expect(result.ok ? '' : result.reason).not.toContain('<script>')
  })

  test('refuses a page that declares no type', () => {
    expect(readPageBytes(utf8('x'), null).ok).toBe(false)
  })

  test("decodes with the header's charset", () => {
    const result = readPageBytes(latin1('<p>été</p>'), 'text/html; charset="ISO-8859-1"')
    expect(result.ok ? result.text : '').toBe('été')
  })

  test("decodes with a markup page's meta charset when the header names none", () => {
    const body = latin1('<meta charset="windows-1252"><p>café</p>')
    expect(readPageBytes(body, 'text/html')).toMatchObject({ text: 'café' })
    const equiv = latin1(
      '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"><p>café</p>'
    )
    expect(readPageBytes(equiv, 'text/html')).toMatchObject({ text: 'café' })
  })

  test('falls back to UTF-8 for an unknown label', () => {
    expect(readPageBytes(utf8('<p>été</p>'), 'text/html; charset=nonsense')).toMatchObject({
      text: 'été',
    })
  })
})
