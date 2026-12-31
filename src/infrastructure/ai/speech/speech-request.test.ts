/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { parseTranscript, whisperCppText } from './speech-request'

const segments = [
  { start: 0, end: 4.2, text: ' Je suis fat' },
  { start: 4.2, end: 7.9, text: 'igué, mais calme.' },
  { start: 7.9, end: 9, text: ' Question 1.' },
]

describe('whisperCppText', () => {
  test('joins the untrimmed segments so a word split across two reads whole', () => {
    expect(whisperCppText({ segments }, 'ignored')).toBe('Je suis fatigué, mais calme. Question 1.')
  })

  test('collapses whitespace runs, line breaks included, inside the segments', () => {
    expect(whisperCppText({ segments: [{ text: ' a\n\n b ' }, { text: '  c' }] }, '')).toBe('a b c')
  })

  test('without segments, a break after a space is a space and any other break is dropped', () => {
    expect(whisperCppText({}, ' Je suis fat\nigué,\n mais calme. ')).toBe(
      'Je suis fatigué, mais calme.'
    )
  })

  test('a punctuation-only segment attaches to the word before it', () => {
    expect(
      whisperCppText({ segments: [{ text: ' Bonjour' }, { text: '.' }, { text: ' Ça va ?' }] }, '')
    ).toBe('Bonjour. Ça va ?')
  })

  test('an empty segment list falls back to the body text', () => {
    expect(whisperCppText({ segments: [] }, ' Je suis fat\nigué.')).toBe('Je suis fatigué.')
  })

  test('skips a segment with no text', () => {
    expect(whisperCppText({ segments: [{ text: ' a' }, { start: 1 }, { text: 'b' }] }, '')).toBe(
      'ab'
    )
  })
})

describe('parseTranscript', () => {
  const body = { text: ' Je suis fat\nigué, mais calme.\n Question 1.', segments }

  test('whisper.cpp text is rebuilt from its segments; timestamped segments stay trimmed', () => {
    const transcript = Effect.runSync(
      parseTranscript(body, { model: undefined, timestamps: true, joinSegments: true })
    )
    expect(transcript.text).toBe('Je suis fatigué, mais calme. Question 1.')
    expect(transcript.segments?.map((segment) => segment.text)).toEqual([
      'Je suis fat',
      'igué, mais calme.',
      'Question 1.',
    ])
  })

  test('other providers keep the body text, only trimmed', () => {
    const transcript = Effect.runSync(
      parseTranscript({ text: '  Bonjour.  ' }, { model: 'whisper-1', timestamps: false })
    )
    expect(transcript.text).toBe('Bonjour.')
    expect(transcript.model).toBe('whisper-1')
  })
})
