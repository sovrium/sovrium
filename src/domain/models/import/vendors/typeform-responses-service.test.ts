/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { typeformResponsesOf } from './typeform-responses-service'
import type { CanonicalForm } from '../canonical-form'

const NAME: CanonicalForm['questions'][number] = {
  sourceId: 'q1',
  ref: 'name',
  title: 'Your name',
  sourceType: 'short_text',
  required: true,
}

const page = (items: readonly unknown[]) => ({ items, total_items: items.length, page_count: 1 })

const item = (token: string, answers: readonly unknown[], extra: Record<string, unknown> = {}) => ({
  token,
  submitted_at: '2026-10-01T10:00:00Z',
  answers,
  ...extra,
})

const text = (id: string, ref: string, value: string) => ({
  field: { id, ref, type: 'short_text' },
  type: 'text',
  text: value,
})

describe('typeformResponsesOf', () => {
  test('an answer whose field was rebuilt is matched by ref', () => {
    const read = typeformResponsesOf(
      [page([item('t1', [text('rebuilt', 'name', 'Ada')])])],
      [NAME],
      new Set(),
      new Map()
    )
    expect(read.responses[0]?.answers).toEqual({ q1: 'Ada' })
    expect(read.retired).toEqual([])
  })

  test('a ref match never overwrites the answer the question has of its own', () => {
    const read = typeformResponsesOf(
      [page([item('t1', [text('old', 'name', 'Before'), text('q1', 'name', 'Ada')])])],
      [NAME],
      new Set(),
      new Map()
    )
    expect(read.responses[0]?.answers).toEqual({ old: 'Before', q1: 'Ada' })
    expect(read.retired.map((one) => one.sourceId)).toEqual(['old'])
  })

  test('choices, dates and the computed score are read in the columns’ shape', () => {
    const read = typeformResponsesOf(
      [
        page([
          item(
            't1',
            [
              { field: { id: 'c' }, type: 'choices', choices: { labels: ['A', 'B'], other: 'C' } },
              { field: { id: 'd' }, type: 'date', date: '2012-03-20T00:00:00Z' },
            ],
            { calculated: { score: 7 }, hidden: { utm_source: 'mail', skipped: 3 } }
          ),
        ]),
      ],
      [],
      new Set(['score']),
      new Map()
    )
    const [response] = read.responses
    expect(response?.answers).toEqual({ c: ['A', 'B', 'C'], d: '2012-03-20' })
    expect(response?.variables).toEqual({ score: 7 })
    expect(response?.hidden).toEqual({ utm_source: 'mail' })
  })
})
