/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_TEXT_READ,
  questionShapeOf,
  stopWordsFor,
  summariseQuestion,
} from './form-results-service'

const radio = {
  kind: 'standalone',
  name: 'session',
  label: 'Session',
  inputType: 'radio',
  options: [
    { value: 'pottery', label: 'Pottery' },
    { value: 'weaving', label: 'Weaving' },
  ],
}
const scale = { kind: 'standalone', name: 'overall', inputType: 'scale', scale: { min: 1, max: 5 } }
const comments = { kind: 'standalone', name: 'comments', inputType: 'long-text' }
const stopWords = stopWordsFor('en')

const summarise = (
  field: typeof radio | typeof scale | typeof comments,
  rows: object[],
  latest?: number
) =>
  summariseQuestion(
    { name: field.name, ...(latest === undefined ? {} : { latest }) },
    questionShapeOf(field, [])!,
    { label: field.name, rows: rows as Record<string, unknown>[], stopWords }
  )

/** A text answer of 2,000 characters. */
const longAnswer = (seed: number) =>
  `${'clay kiln glaze terrace teacher session evening '.repeat(42)}${seed}`.slice(0, 2000)

describe('questionShapeOf', () => {
  test('reads choices, averages and words, and nothing it cannot count', () => {
    expect(questionShapeOf(radio, [])?.kind).toBe('choice')
    expect(questionShapeOf(scale, [])).toEqual({ kind: 'average', marks: [1, 2, 3, 4, 5] })
    expect(questionShapeOf(comments, [])?.kind).toBe('words')
    expect(
      questionShapeOf({ kind: 'standalone', name: 'e', inputType: 'email' }, [])
    ).toBeUndefined()
    expect(
      questionShapeOf({ kind: 'table-field', column: 'note' }, [{ name: 'note', type: 'email' }])
    ).toBeUndefined()
  })
})

describe('summariseQuestion', () => {
  test('counts each choice and its share of the answers', () => {
    const summary = summarise(radio, [
      { session: 'pottery' },
      { session: 'pottery' },
      { session: 'weaving' },
      { session: '' },
    ])
    expect(summary).toMatchObject({
      total: 3,
      options: [
        { label: 'Pottery', count: 2, share: 67 },
        { label: 'Weaving', count: 1, share: 33 },
      ],
    })
  })

  test('averages to one decimal and counts each mark', () => {
    const summary = summarise(scale, [{ overall: 5 }, { overall: 4 }, { overall: 4 }, {}])
    expect(summary).toMatchObject({ total: 3, average: 4.3 })
    expect(summary.kind === 'average' && summary.marks[3]).toEqual({ mark: 4, count: 2 })
  })

  test('lists only words two answers share, once per answer, and the newest answers', () => {
    const summary = summarise(
      comments,
      [
        { comments: 'Clay, clay, CLAY everywhere' },
        { comments: 'The clay and the kiln' },
        { comments: 'A lovely kiln' },
        { comments: 'Only mine' },
      ],
      2
    )
    expect(summary.kind === 'words' && summary.words).toEqual([
      { word: 'clay', count: 2 },
      { word: 'kiln', count: 2 },
    ])
    expect(summary.kind === 'words' && summary.latest).toEqual([
      'Clay, clay, CLAY everywhere',
      'The clay and the kiln',
    ])
  })

  test('summarises 10,000 answers of 50 questions within one second', () => {
    const rows = Array.from({ length: 10_000 }, (_, index) => ({
      session: index % 3 === 0 ? 'pottery' : 'weaving',
      overall: (index % 5) + 1,
      comments: `answer number ${index} about the clay and the kiln, with a long tail of words`,
    }))
    const started = performance.now()
    Array.from({ length: 50 }, (_, index) => summarise([radio, scale, comments][index % 3]!, rows))
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('a question answered fewer than minAnswers times awaits the rest and shows no figure', () => {
    const summary = summariseQuestion({ name: 'overall' }, questionShapeOf(scale, [])!, {
      label: 'Overall',
      rows: [{ overall: 5 }, { overall: 4 }, {}, {}, {}],
      stopWords,
      minAnswers: 5,
    })
    expect(summary).toEqual({
      kind: 'awaited',
      name: 'overall',
      label: 'Overall',
      total: 2,
      missing: 3,
    })
  })

  test('never lists a word longer than 40 characters, and cuts a latest answer at 2,000', () => {
    const long = 'pneumonoultramicroscopicsilicovolcanoconiosis'
    const tail = 'x'.repeat(2500)
    const summary = summarise(
      comments,
      [{ comments: tail }, { comments: `${long} long day` }, { comments: `${long} long week` }],
      1
    )
    expect(summary.kind === 'words' && summary.words.map((entry) => entry.word)).toEqual(['long'])
    expect(summary.kind === 'words' && summary.latest[0]).toBe(`${'x'.repeat(MAX_TEXT_READ)}…`)
  })

  test('an Other choice counts its typed answers on one more row, so the shares add up', () => {
    const summary = summariseQuestion(
      { name: 'session' },
      questionShapeOf({ ...radio, other: {} }, [])!,
      {
        label: 'Session',
        rows: [
          { session: 'pottery' },
          { session: 'weaving' },
          { session: 'Glass blowing' },
          { session: 'Raku firing' },
        ],
        stopWords,
      }
    )
    expect(summary).toMatchObject({
      options: [
        { label: 'Pottery', count: 1, share: 25 },
        { label: 'Weaving', count: 1, share: 25 },
      ],
      other: { count: 2, share: 50 },
    })
  })

  test('counts the words of a text question over at most 200,000 characters, newest first', () => {
    const rows = [
      ...Array.from({ length: 100 }, () => ({ comments: `glaze ${'a'.repeat(1994)}` })),
      { comments: 'kiln kiln' },
      { comments: 'kiln oven' },
    ]
    const summary = summarise(comments, rows)
    expect(summary.kind === 'words' && summary.words.map((entry) => entry.word)).toEqual(['glaze'])
  })

  test('summarises 10,000 answers of 2,000 characters for three text questions within one second', () => {
    const rows = Array.from({ length: 10_000 }, (_, index) => ({
      first: longAnswer(index),
      second: longAnswer(index + 1),
      third: longAnswer(index + 2),
    }))
    Bun.gc(true)
    const heapBefore = process.memoryUsage().heapUsed
    const started = performance.now()
    const summaries = ['first', 'second', 'third'].map((name) =>
      summariseQuestion({ name, latest: 20 }, { kind: 'words' }, { label: name, rows, stopWords })
    )
    expect(performance.now() - started).toBeLessThan(1000)
    expect(summaries.every((summary) => summary.kind === 'words')).toBe(true)
    Bun.gc(true)
    expect(process.memoryUsage().heapUsed - heapBefore).toBeLessThan(16 * 1024 * 1024)
  })
})
