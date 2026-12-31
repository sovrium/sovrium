/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { commentCountLabel } from './comment-count-label-service'

const english = { one: '{count} comment', other: '{count} comments', locale: 'en-GB' }
const french = { one: '{count} commentaire', other: '{count} commentaires', locale: 'fr-FR' }

describe('commentCountLabel', () => {
  test('picks the page language plural for the number', () => {
    expect(commentCountLabel(1, { words: english })).toBe('1 comment')
    expect(commentCountLabel(2, { words: english })).toBe('2 comments')
    expect(commentCountLabel(0, { words: english })).toBe('0 comments')
    // French counts zero as singular.
    expect(commentCountLabel(0, { words: french })).toBe('0 commentaire')
    expect(commentCountLabel(2, { words: french })).toBe('2 commentaires')
  })

  test('reads English when no locale is given', () => {
    const words = { one: english.one, other: english.other }
    expect(commentCountLabel(1, { words })).toBe('1 comment')
    expect(commentCountLabel(3, { words })).toBe('3 comments')
  })

  test("applies the author's format as written for every number", () => {
    expect(commentCountLabel(1, { format: '{count} notes', words: english })).toBe('1 notes')
    expect(commentCountLabel(7, { format: 'Notes: {count}', words: english })).toBe('Notes: 7')
  })

  test("names zero with the author's emptyText, and only zero", () => {
    const parts = { emptyText: 'Be the first', words: english }
    expect(commentCountLabel(0, parts)).toBe('Be the first')
    expect(commentCountLabel(1, parts)).toBe('1 comment')
  })

  test('picks the wording of the plural form a forms map gives the number', () => {
    const format = { one: '{count} reply', other: '{count} replies' }
    expect(commentCountLabel(0, { format, words: english })).toBe('0 replies')
    expect(commentCountLabel(1, { format, words: english })).toBe('1 reply')
    expect(commentCountLabel(2, { format, words: english })).toBe('2 replies')
  })

  test('falls back to other for a form the map leaves out', () => {
    expect(commentCountLabel(1, { format: { other: '{count} replies' }, words: english })).toBe(
      '1 replies'
    )
    // French reads zero in its "one" form; the map has none, so "other".
    const format = { many: '{count} réponses', other: '{count} réponses' }
    expect(commentCountLabel(0, { format, words: french })).toBe('0 réponses')
  })

  test('reads emptyText at zero before a forms map', () => {
    const parts = { format: { zero: 'none', other: '{count} replies' }, emptyText: 'Be the first' }
    expect(commentCountLabel(0, { ...parts, words: english })).toBe('Be the first')
  })
})
