/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { blankCodeSegments, markdownSegments, proseOf } from './markdown-segments'

// =============================================================================
// The invariant both consumers rest on
// =============================================================================

describe('markdownSegments — reconstruction', () => {
  const documents = [
    'plain prose with no code at all',
    'a `span` here',
    '```md\n[a](b.md)\n```\n',
    '~~~\ntilde\n~~~\n',
    'stray ` backtick',
    '``a ` b`` tail',
    'trailing newline\n',
    '',
    '`',
    '```\nunclosed fence\n',
  ]

  test('concatenating every segment reproduces the input byte for byte', () => {
    // The flattener rebuilds a document it only partly rewrites, and
    // blankCodeSegments preserves every offset. Both are false the moment a
    // single byte is dropped, and both fail SILENTLY when that happens.
    for (const markdown of documents) {
      expect(
        markdownSegments(markdown)
          .map((segment) => segment.text)
          .join('')
      ).toBe(markdown)
    }
  })

  test('every segment is labelled prose or code', () => {
    // Not "and none is empty": a document whose LAST line is empty and inside
    // an unclosed fence emits one empty code segment. Harmless — reconstruction
    // and blanking are both still exact — and deliberately left alone, because
    // the generator's byte-gated output rests on this function's exact output.
    for (const markdown of documents) {
      for (const segment of markdownSegments(markdown)) {
        expect(['prose', 'code']).toContain(segment.kind)
      }
    }
  })
})

// =============================================================================
// Inline code spans (CommonMark's exact-run rule)
// =============================================================================

describe('markdownSegments — inline spans', () => {
  test('a backtick run is closed only by a run of the SAME length', () => {
    expect(markdownSegments('``a ` b`` tail')).toEqual([
      { text: '``a ` b``', kind: 'code' },
      { text: ' tail', kind: 'prose' },
    ])
  })

  test('an unmatched run is ordinary text, not an unterminated span', () => {
    // The whole reason a regex cannot stand in for this: one stray backtick
    // must not swallow the rest of the paragraph.
    expect(proseOf('lone ` backtick then more')).toEqual(['lone ` backtick then more'])
  })

  test('a span legally spans a newline inside one paragraph', () => {
    expect(proseOf('start `code\nacross` end')).toEqual(['start ', ' end'])
  })
})

// =============================================================================
// Fenced blocks (resolved FIRST)
// =============================================================================

describe('markdownSegments — fences', () => {
  test('recognises backtick and tilde fences, and fences longer than three', () => {
    for (const [open, close] of [
      ['```', '```'],
      ['~~~', '~~~'],
      ['````', '````'],
      ['```md', '```'],
    ]) {
      expect(proseOf(`${open}\ninside\n${close}\nafter`)).toEqual(['after'])
    }
  })

  test('a longer closer closes a shorter opener; a shorter one does not', () => {
    expect(proseOf('```\nin\n````\nafter')).toEqual(['after'])
    expect(proseOf('````\nin\n```\nstill in')).toEqual([])
  })

  test('a fence wins over an inline span left hanging above it', () => {
    // Blocks resolve before inline spans. If this inverted, the stray backtick
    // would pair with one inside the fence and hide the prose after it.
    expect(proseOf('stray ` here\n\n```\n[a](b.md)\n```\n\nafter')).toEqual([
      'stray ` here\n\n',
      '\nafter',
    ])
  })

  test('an unclosed fence runs to end of document', () => {
    expect(proseOf('```\nnever closed\nstill code')).toEqual([])
  })

  test('a backtick info string may not contain a backtick', () => {
    // CommonMark: `` ```a`b `` is a paragraph, not a fence opener.
    expect(proseOf('```a`b\nprose')).toEqual(['```a`b\nprose'])
  })

  test('four-space indentation is deliberately NOT a code block', () => {
    // Inside a list item — most of this corpus — four spaces is ordinary
    // continuation. Treating it as code would hide real prose from the guards,
    // and the failure would be silent in the direction that publishes 404s.
    expect(proseOf('-   item\n    continued [a](b.md)')).toEqual([
      '-   item\n    continued [a](b.md)',
    ])
  })
})

// =============================================================================
// blankCodeSegments — the gate's view
// =============================================================================

describe('blankCodeSegments', () => {
  test('preserves length and line structure exactly', () => {
    // A consumer that counts lines or slices offsets takes this rather than
    // proseOf, whose joined output shortens any document containing a fence.
    const md = 'a `span` b\n\n```md\n[x](y.md)\n```\n\ntail'
    const blanked = blankCodeSegments(md)

    expect(blanked.length).toBe(md.length)
    expect(blanked.split('\n').length).toBe(md.split('\n').length)
  })

  test('replaces code with spaces and leaves prose untouched', () => {
    const span = '`[a](b.md)`'

    expect(blankCodeSegments(`see ${span} here`)).toBe(`see ${' '.repeat(span.length)} here`)
  })

  test('blanks a fence body while keeping its newlines', () => {
    expect(blankCodeSegments('p\n```\nqq\n```\nt')).toBe('p\n   \n  \n   \nt')
  })

  test('a document with no code is returned unchanged', () => {
    const md = 'nothing to blank here\nat all'

    expect(blankCodeSegments(md)).toBe(md)
  })
})
