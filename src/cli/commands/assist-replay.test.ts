/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { conversationEntries, exchangesAnsweredBy, messagesOf, replayOf } from './assist-replay'
import type { StoredLine } from './assist-transcript'

const at = (second: number): string => `2026-12-18T17:00:${String(second).padStart(2, '0')}Z`

const LOCAL = 'ollama http://127.0.0.1:11434'
const CLOUD = 'openai https://api.openai.com'

/** One request: the message, words before a call, a plan and a change, then the final words. */
const GROWERS: readonly StoredLine[] = [
  { at: at(1), type: 'message', turnId: 't1', text: 'Keep a list of the growers I buy from' },
  { at: at(2), type: 'plan', turnId: 't1', text: 'Add the growers.' },
  { at: at(3), type: 'content', turnId: 't1', text: 'I will add the growers.', place: LOCAL },
  { at: at(4), type: 'progress', turnId: 't1' },
  { at: at(5), type: 'change', turnId: 't1', text: 'Added Growers.' },
  { at: at(6), type: 'content', turnId: 't1', text: 'You can track them now.', place: LOCAL },
  { at: at(7), type: 'done', turnId: 't1' },
]

describe('messagesOf', () => {
  test('is what the person wrote, never the words of the AI', () => {
    expect(messagesOf(GROWERS)).toEqual(['Keep a list of the growers I buy from'])
    expect(messagesOf([])).toEqual([])
  })
})

describe('conversationEntries', () => {
  test('the message, the change card and the final words, oldest first, nothing else', () => {
    expect(conversationEntries(GROWERS)).toEqual([
      { at: at(1), kind: 'message', text: 'Keep a list of the growers I buy from' },
      { at: at(5), kind: 'change', text: 'Added Growers.' },
      { at: at(6), kind: 'answer', text: 'You can track them now.' },
    ])
  })

  test('a change names its page, and nothing else its line carries', () => {
    const lines = GROWERS.map((line) =>
      line.type === 'change'
        ? { ...line, show: '/growers', changeId: 'c1', checkpointId: 'r1' }
        : line
    )
    expect(conversationEntries(lines).find((entry) => entry.kind === 'change')).toEqual({
      at: at(5),
      kind: 'change',
      text: 'Added Growers.',
      show: { path: '/growers' },
    })
  })

  test('the newest 50 entries are kept', () => {
    const lines = Array.from({ length: 60 }, (_, index) => ({
      at: at(index % 60),
      type: 'message',
      turnId: `t${String(index)}`,
      text: `message ${String(index)}`,
    }))
    const entries = conversationEntries(lines)
    expect(entries).toHaveLength(50)
    expect(entries[0]?.text).toBe('message 10')
    expect(entries.at(-1)?.text).toBe('message 59')
  })

  test('the newest entries are kept within 32 KB', () => {
    const lines = Array.from({ length: 10 }, (_, index) => ({
      at: at(index),
      type: 'message',
      turnId: `t${String(index)}`,
      text: `${String(index)}${'x'.repeat(7000)}`,
    }))
    const entries = conversationEntries(lines)
    expect(new TextEncoder().encode(JSON.stringify(entries)).length).toBeLessThanOrEqual(32_768)
    expect(entries.at(-1)?.text.startsWith('9')).toBe(true)
    expect(entries.length).toBeLessThan(10)
  })
})

describe('replayOf', () => {
  test('one exchange per request, with the AI that gave its final words', () => {
    expect(replayOf(GROWERS)).toEqual({
      exchanges: [
        {
          person: 'Keep a list of the growers I buy from',
          said: 'You can track them now.',
          cards: ['Added Growers.'],
          place: LOCAL,
        },
      ],
    })
  })

  test('nothing answered is nothing to send', () => {
    expect(replayOf([])).toEqual({ exchanges: [] })
    expect(exchangesAnsweredBy(replayOf([]), LOCAL)).toEqual([])
  })
})

/** Three requests: the first and the last answered by the local AI, the second by a cloud one. */
const THREE_DAYS: readonly StoredLine[] = [
  { at: at(1), type: 'message', turnId: 't1', text: 'Track my growers' },
  { at: at(2), type: 'content', turnId: 't1', text: 'Growers added.', place: LOCAL },
  { at: at(3), type: 'message', turnId: 't2', text: 'Add a price to each order' },
  { at: at(4), type: 'content', turnId: 't2', text: 'Prices added.', place: CLOUD },
  { at: at(5), type: 'message', turnId: 't3', text: 'Show the late orders' },
  { at: at(6), type: 'content', turnId: 't3', text: 'Late orders shown.', place: LOCAL },
]

describe('exchangesAnsweredBy', () => {
  test('each AI is reminded only of the exchanges it answered itself', () => {
    const replay = replayOf(THREE_DAYS)
    expect(exchangesAnsweredBy(replay, LOCAL)).toEqual([
      { person: 'Track my growers', said: 'Growers added.', cards: [] },
      { person: 'Show the late orders', said: 'Late orders shown.', cards: [] },
    ])
    expect(exchangesAnsweredBy(replay, CLOUD)).toEqual([
      { person: 'Add a price to each order', said: 'Prices added.', cards: [] },
    ])
    expect(exchangesAnsweredBy(replay, undefined)).toEqual([])
  })

  test('an exchange whose final words carry no place is never sent', () => {
    const lines: readonly StoredLine[] = [
      { at: at(1), type: 'message', turnId: 't1', text: 'Track my growers' },
      { at: at(2), type: 'content', turnId: 't1', text: 'Growers added.' },
      { at: at(3), type: 'message', turnId: 't2', text: 'Show the late orders' },
      { at: at(4), type: 'content', turnId: 't2', text: 'Late orders shown.', place: LOCAL },
    ]
    expect(exchangesAnsweredBy(replayOf(lines), LOCAL)).toEqual([
      { person: 'Show the late orders', said: 'Late orders shown.', cards: [] },
    ])
  })

  test('the panel still shows every exchange', () => {
    expect(conversationEntries(THREE_DAYS).map((entry) => entry.text)).toEqual([
      'Track my growers',
      'Growers added.',
      'Add a price to each order',
      'Prices added.',
      'Show the late orders',
      'Late orders shown.',
    ])
  })
})
