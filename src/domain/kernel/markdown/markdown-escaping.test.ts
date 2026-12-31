/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { foldLineBreaks, escapeMarkdownTableCell } from './markdown-escaping'

describe('escapeMarkdownTableCell', () => {
  test('leaves text with no metacharacter untouched', () => {
    expect(escapeMarkdownTableCell('Quarterly review')).toBe('Quarterly review')
  })

  test('escapes a bare pipe — it would otherwise open a column', () => {
    expect(escapeMarkdownTableCell('a|b')).toBe('a\\|b')
  })

  test('escapes a bare backslash', () => {
    expect(escapeMarkdownTableCell('C:\\Users')).toBe('C:\\\\Users')
  })

  test('escapes the backslash BEFORE the pipe it precedes', () => {
    // The case this function exists for. Escaping only the pipe yields `a\\|b`,
    // which GFM reads as an escaped backslash followed by a LIVE separator — so
    // the row splits on input that already looked escaped.
    expect(escapeMarkdownTableCell('a\\|b')).toBe('a\\\\\\|b')
  })

  test('collapses a newline to a space — a raw one ends the table row', () => {
    expect(escapeMarkdownTableCell('first\nsecond')).toBe('first second')
  })

  test('collapses a CRLF the same way', () => {
    expect(escapeMarkdownTableCell('first\r\nsecond')).toBe('first second')
  })

  test('handles the empty string', () => {
    expect(escapeMarkdownTableCell('')).toBe('')
  })

  test('is NOT idempotent — escape once, at the boundary', () => {
    const once = escapeMarkdownTableCell('a|b')
    expect(escapeMarkdownTableCell(once)).toBe('a\\\\\\|b')
  })

  test('the result contains no unescaped pipe', () => {
    for (const input of ['a|b', 'a\\|b', '||', '\\', 'plain']) {
      const escaped = escapeMarkdownTableCell(input)
      // Every surviving pipe is preceded by an odd number of backslashes.
      expect(escaped.replace(/\\./g, '')).not.toContain('|')
    }
  })
})

describe('foldLineBreaks', () => {
  test('leaves a one-line value unchanged', () => {
    expect(foldLineBreaks('Write in the active voice | always')).toBe(
      'Write in the active voice | always'
    )
  })

  test('folds every line break into one space, so no heading or table can start', () => {
    expect(foldLineBreaks('Be brief\n## Colors\n| primary | #000 |')).toBe(
      'Be brief ## Colors | primary | #000 |'
    )
    expect(foldLineBreaks('a \r\n  b\rc')).toBe('a b c')
  })
})
