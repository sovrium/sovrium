/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createThinkTagSplitter, splitThinkTags, type SplitPiece } from './think-tag-splitter'

const run = (deltas: readonly string[]): readonly SplitPiece[] => {
  const splitter = createThinkTagSplitter()
  return [...deltas.flatMap((delta) => splitter.feed(delta)), ...splitter.flush()]
}

const joined = (pieces: readonly SplitPiece[], kind: SplitPiece['kind']): string =>
  pieces
    .filter((piece) => piece.kind === kind)
    .map((piece) => piece.text)
    .join('')

describe('createThinkTagSplitter', () => {
  test('passes text with no tags through as content', () => {
    expect(run(['We open', ' at 9:00.'])).toEqual([
      { kind: 'content', text: 'We open' },
      { kind: 'content', text: ' at 9:00.' },
    ])
  })

  test('splits reasoning streamed between tags from the answer after them', () => {
    const pieces = run([
      '<think>The 2026 rate card',
      ' lists 120 EUR.</think>',
      'Our day rate',
      ' is 120 EUR.',
    ])
    expect(joined(pieces, 'reasoning')).toBe('The 2026 rate card lists 120 EUR.')
    expect(joined(pieces, 'content')).toBe('Our day rate is 120 EUR.')
  })

  test('recognises a tag split across two deltas', () => {
    const pieces = run(['<thi', 'nk>draft</th', 'ink>final'])
    expect(joined(pieces, 'reasoning')).toBe('draft')
    expect(joined(pieces, 'content')).toBe('final')
  })

  test('releases a held prefix that turned out not to be a tag', () => {
    const pieces = run(['a <th', 'ree-way split'])
    expect(joined(pieces, 'content')).toBe('a <three-way split')
    expect(joined(pieces, 'reasoning')).toBe('')
  })

  test('keeps an unterminated reasoning block as reasoning', () => {
    const pieces = run(['<think>still thinking'])
    expect(joined(pieces, 'reasoning')).toBe('still thinking')
    expect(joined(pieces, 'content')).toBe('')
  })
})

describe('splitThinkTags', () => {
  test('splits a whole reply', () => {
    expect(splitThinkTags('<think>Rate card: 120.</think>It is 120 EUR.')).toEqual({
      content: 'It is 120 EUR.',
      reasoning: 'Rate card: 120.',
    })
  })
})
