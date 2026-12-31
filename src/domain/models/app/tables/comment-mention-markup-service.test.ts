/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decodeMentionMarkup,
  encodeMentionPicks,
  extractMentionIds,
  mentionMarkup,
  splitMentionMarkup,
} from './comment-mention-markup-service'

describe('splitMentionMarkup', () => {
  test('cuts a body into text runs and mention tokens, in order', () => {
    expect(splitMentionMarkup('Hi @[u1], meet @[u-2].')).toEqual([
      { kind: 'text', text: 'Hi ' },
      { kind: 'mention', id: 'u1' },
      { kind: 'text', text: ', meet ' },
      { kind: 'mention', id: 'u-2' },
      { kind: 'text', text: '.' },
    ])
  })

  test('a body with no token is one text run, and an empty body is none', () => {
    expect(splitMentionMarkup('plain @Carol')).toEqual([{ kind: 'text', text: 'plain @Carol' }])
    expect(splitMentionMarkup('')).toEqual([])
  })

  test('adjacent tokens produce no empty text run between them', () => {
    expect(splitMentionMarkup('@[a]@[b]')).toEqual([
      { kind: 'mention', id: 'a' },
      { kind: 'mention', id: 'b' },
    ])
  })

  test('brackets that do not hold an id are text, not a token', () => {
    expect(splitMentionMarkup('@[] and @[a b] and @[<x>]')).toEqual([
      { kind: 'text', text: '@[] and @[a b] and @[<x>]' },
    ])
  })
})

describe('extractMentionIds', () => {
  test('lists each mentioned id once, in first-mention order', () => {
    expect(extractMentionIds('@[b] then @[a] then @[b] again')).toEqual(['b', 'a'])
  })

  test('a body without markup mentions nobody', () => {
    expect(extractMentionIds('Ask @Carol Dupont')).toEqual([])
  })
})

describe('encodeMentionPicks', () => {
  const carol = { label: '@Carol Dupont', markup: mentionMarkup('c1') }

  test('swaps a picked name for its markup', () => {
    expect(encodeMentionPicks('Ask @Carol Dupont now', [carol])).toBe('Ask @[c1] now')
  })

  test('without picks the text is unchanged — a typed name is plain text', () => {
    expect(encodeMentionPicks('Ask @Carol Dupont now', [])).toBe('Ask @Carol Dupont now')
  })

  test('each pick consumes one occurrence, leaving a further typed one alone', () => {
    expect(encodeMentionPicks('@Carol Dupont and @Carol Dupont', [carol])).toBe(
      '@[c1] and @Carol Dupont'
    )
    expect(encodeMentionPicks('@Carol Dupont and @Carol Dupont', [carol, carol])).toBe(
      '@[c1] and @[c1]'
    )
  })

  test('a pick whose name was deleted from the text is dropped', () => {
    expect(encodeMentionPicks('never mind', [carol])).toBe('never mind')
  })

  test('picks are encoded wherever they sit, whatever order they were made in', () => {
    const camille = { label: '@Camille Roux', markup: mentionMarkup('c2') }
    expect(encodeMentionPicks('@Camille Roux, @Carol Dupont', [carol, camille])).toBe(
      '@[c2], @[c1]'
    )
  })
})

describe('decodeMentionMarkup', () => {
  const names: Readonly<Record<string, string>> = { c1: 'Carol Dupont' }
  const labelFor = (id: string): string => `@${names[id] ?? 'unknown user'}`

  test('shows names in place of tokens and round-trips through its picks', () => {
    const content = '@[c1] and @[ghost] called.'
    const decoded = decodeMentionMarkup(content, labelFor)
    expect(decoded.text).toBe('@Carol Dupont and @unknown user called.')
    expect(encodeMentionPicks(decoded.text, decoded.picks)).toBe(content)
  })

  test('an edit appended after the names keeps every token', () => {
    const decoded = decodeMentionMarkup('@[c1] the landlord called.', labelFor)
    expect(encodeMentionPicks(`${decoded.text} Twice.`, decoded.picks)).toBe(
      '@[c1] the landlord called. Twice.'
    )
  })
})
