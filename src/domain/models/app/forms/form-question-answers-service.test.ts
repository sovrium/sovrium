/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  coerceQuestionAnswers,
  findQuestionAnswerRefusal,
  questionShapesOf,
  scaleBoundsOf,
} from './form-question-answers-service'

const fields = [
  { kind: 'table-field', column: 'email' },
  { kind: 'standalone', name: 'recommend', inputType: 'scale', scale: { preset: 'nps' as const } },
  { kind: 'standalone', name: 'ease', inputType: 'scale' },
  { kind: 'table-field', column: 'effort', scale: { min: 1, max: 7 } },
]

describe('scaleBoundsOf', () => {
  test('nps runs 0 to 10, an unwritten scale 1 to 5', () => {
    expect(scaleBoundsOf({ preset: 'nps' })).toEqual({ min: 0, max: 10 })
    expect(scaleBoundsOf({})).toEqual({ min: 1, max: 5 })
    expect(scaleBoundsOf({ min: 0, max: 7 })).toEqual({ min: 0, max: 7 })
  })
})

describe('questionShapesOf', () => {
  test('reads every scale question, standalone and bound', () => {
    expect(questionShapesOf(fields).map((question) => question.name)).toEqual([
      'recommend',
      'ease',
      'effort',
    ])
  })
})

describe('coerceQuestionAnswers', () => {
  test('turns a scale answer posted as text into its number, and leaves the rest', () => {
    const questions = questionShapesOf(fields)
    expect(
      coerceQuestionAnswers(questions, { email: 'a@example.org', recommend: '9', ease: 'x' })
    ).toEqual({ email: 'a@example.org', recommend: 9, ease: 'x' })
  })

  test.each(['1e1', ' 5', '0x5', '5.0', '+5', '-0'])(
    'leaves %p as text, a number no radio of the page posts',
    (posted) => {
      expect(coerceQuestionAnswers(questionShapesOf(fields), { recommend: posted })).toEqual({
        recommend: posted,
      })
    }
  )

  test('reads a question named after an Object method by its own key only', () => {
    const named = questionShapesOf([{ kind: 'standalone', name: 'toString', inputType: 'scale' }])
    expect(coerceQuestionAnswers(named, {})).toEqual({})
    expect(findQuestionAnswerRefusal(named, {})).toBeUndefined()
  })
})

describe('findQuestionAnswerRefusal', () => {
  const questions = questionShapesOf(fields)

  test('accepts whole numbers on the scale', () => {
    expect(findQuestionAnswerRefusal(questions, { recommend: 0, ease: 5, effort: 7 })).toBe(
      undefined
    )
  })

  test.each([
    ['off the top', { recommend: 11 }, 'recommend'],
    ['below the start', { ease: 0 }, 'ease'],
    ['not whole', { recommend: 7.5 }, 'recommend'],
    ['not a number', { effort: 'many' }, 'effort'],
    ['written in exponent form', { recommend: '1e1' }, 'recommend'],
  ])('refuses an answer %s, naming the question', (_case, body, name) => {
    expect(findQuestionAnswerRefusal(questions, body)?.name).toBe(name)
  })

  test('leaves an unanswered question to the required check', () => {
    expect(findQuestionAnswerRefusal(questions, { recommend: '' })).toBeUndefined()
  })
})

describe('ranking answers', () => {
  const ranked = questionShapesOf(
    [
      {
        kind: 'standalone',
        name: 'top',
        inputType: 'ranking',
        options: [{ value: 'price' }, { value: 'quality' }],
      },
      { kind: 'table-field', column: 'priorities', ranking: true },
    ],
    [{ name: 'priorities', options: ['Price', { value: 'Support' }] }]
  )

  test('a bound ranking orders its column options', () => {
    expect(ranked.at(1)).toEqual({
      kind: 'ranking',
      name: 'priorities',
      options: ['Price', 'Support'],
    })
  })

  test('accepts every option once, refuses one left out, repeated or unknown', () => {
    expect(findQuestionAnswerRefusal(ranked, { top: ['quality', 'price'] })).toBeUndefined()
    expect(findQuestionAnswerRefusal(ranked, { top: ['quality'] })?.name).toBe('top')
    expect(findQuestionAnswerRefusal(ranked, { top: ['quality', 'quality'] })?.name).toBe('top')
    expect(findQuestionAnswerRefusal(ranked, { top: ['quality', 'parking'] })?.name).toBe('top')
  })

  test('a lone option posted as text becomes a list', () => {
    expect(coerceQuestionAnswers(ranked, { top: 'price' })).toEqual({ top: ['price'] })
  })
})

describe('a ranking posted from a page', () => {
  const ranked = questionShapesOf([
    {
      kind: 'standalone',
      name: 'top',
      inputType: 'ranking',
      options: [{ value: 'a' }, { value: 'b' }],
    },
  ])

  test('is unanswered when its box was not ticked, and the marker is never kept', () => {
    expect(coerceQuestionAnswers(ranked, { top: ['a', 'b'], 'top[set]': 'no' })).toEqual({})
  })

  test('is the order posted once its box is ticked, posted or collected', () => {
    expect(coerceQuestionAnswers(ranked, { top: ['b', 'a'], 'top[set]': ['no', 'yes'] })).toEqual({
      top: ['b', 'a'],
    })
    expect(coerceQuestionAnswers(ranked, { top: ['b', 'a'], 'top[set]': true })).toEqual({
      top: ['b', 'a'],
    })
  })

  test('is the list a client sends without the marker', () => {
    expect(coerceQuestionAnswers(ranked, { top: ['b', 'a'] })).toEqual({ top: ['b', 'a'] })
  })
})
