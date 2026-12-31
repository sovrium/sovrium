/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { splitTextBlocks, stripUnderline, textBlocksToPlain, underlineAt } from './text-blocks'

describe('splitTextBlocks', () => {
  test('a text with no list line is one block holding the source unchanged', () => {
    const source = 'One line\n\nanother, with **bold** and 2 apples'
    expect(splitTextBlocks(source)).toEqual([{ kind: 'text', source }])
  })

  test('reads bulleted and numbered lists between plain lines', () => {
    expect(
      splitTextBlocks('Bring:\n- a passport\n* two photos\n\nThen:\n3. arrive\n4. wait')
    ).toEqual([
      { kind: 'text', source: 'Bring:' },
      { kind: 'bullets', items: ['a passport', 'two photos'] },
      { kind: 'text', source: 'Then:' },
      { kind: 'numbers', start: 3, items: ['arrive', 'wait'] },
    ])
  })

  test('a plain line, a blank line or the other kind ends a list', () => {
    expect(splitTextBlocks('- a\nplain\n- b\n\n- c\n1. d')).toEqual([
      { kind: 'bullets', items: ['a'] },
      { kind: 'text', source: 'plain' },
      { kind: 'bullets', items: ['b'] },
      { kind: 'bullets', items: ['c'] },
      { kind: 'numbers', start: 1, items: ['d'] },
    ])
  })

  test('indentation is ignored, so nothing nests', () => {
    expect(splitTextBlocks('- a\n    - b\n\t- c')).toEqual([
      { kind: 'bullets', items: ['a', 'b', 'c'] },
    ])
  })

  test('an escaped marker, a dash without a space or bold keeps the line plain', () => {
    const source = '\\- not a list\n1\\. nor this\n\\* nor this\n-nor this\n**bold** line'
    expect(splitTextBlocks(source)).toEqual([{ kind: 'text', source }])
  })

  test('a 10,000-item list is read in one linear pass', () => {
    const source = Array.from({ length: 10_000 }, (_, index) => `- item ${String(index)}`).join(
      '\n'
    )
    const started = performance.now()
    const blocks = splitTextBlocks(source)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.kind === 'bullets' ? blocks[0].items.length : 0).toBe(10_000)
  })
})

describe('underlineAt', () => {
  test('finds a span on one line', () => {
    expect(underlineAt('a ++b c++ d', 2)).toEqual({ inner: 4, close: 7, end: 9 })
  })

  test('no span when unclosed, spaced, glued to a word, or across a line', () => {
    expect(underlineAt('++open', 0)).toBeUndefined()
    expect(underlineAt('++ spaced ++', 0)).toBeUndefined()
    expect(underlineAt('C++ and C++', 1)).toBeUndefined()
    expect(underlineAt('++a\nb++', 0)).toBeUndefined()
  })
})

describe('stripUnderline', () => {
  test('keeps the words of a span and leaves C++ alone', () => {
    expect(stripUnderline('arrive ++early++, learn C++ or C++')).toBe(
      'arrive early, learn C++ or C++'
    )
  })
})

describe('textBlocksToPlain', () => {
  test('drops underline markers and joins a list by a space', () => {
    expect(textBlocksToPlain('Bring:\n- a\n- b\n++Then++:\n3. c')).toBe('Bring:\na b\nThen:\nc')
  })

  test('a text with no list is unchanged but for underline', () => {
    expect(textBlocksToPlain('one\ntwo')).toBe('one\ntwo')
  })
})

/**
 * `bytes` of openers that never close, the text a scan restarting at each
 * opener reads in squared time.
 */
const unclosed = (bytes: number): string => '++a '.repeat(bytes / 4)

/** The milliseconds `read` takes. */
const timed = (read: () => unknown): number => {
  const started = performance.now()
  read()
  return performance.now() - started
}

describe('the underline reading is linear in the length of the text', () => {
  test('reads 40 KB of unclosed openers well within a frame budget, unchanged', () => {
    const text = unclosed(40_000)
    expect(stripUnderline(text)).toBe(text)
    expect(timed(() => stripUnderline(text))).toBeLessThan(250)
  })

  test('reads 400 KB of unclosed openers in well under a second', () => {
    const text = unclosed(400_000)
    expect(timed(() => stripUnderline(text))).toBeLessThan(1000)
  })

  test('still reads each span on its line, the first close after its first word', () => {
    expect(stripUnderline('++a+++ b')).toBe('a+ b')
    expect(stripUnderline('++one\ntwo++')).toBe('++one\ntwo++')
    expect(stripUnderline('x ++one++ and ++two++')).toBe('x one and two')
    expect(underlineAt('++a ++b++', 0)).toEqual({ inner: 2, close: 7, end: 9 })
  })
})
