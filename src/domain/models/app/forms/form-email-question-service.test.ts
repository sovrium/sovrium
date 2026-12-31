/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailQuestionOf, firstAnswerOf } from './form-email-question-service'

const nps = { kind: 'table-field', column: 'score', label: 'Score?', scale: { preset: 'nps' } }
const comment = { kind: 'table-field', column: 'comment', label: 'Comment?' }

describe('emailQuestionOf', () => {
  test('a multi-step NPS question gives eleven numbered answers', () => {
    const question = emailQuestionOf(
      {
        name: 'nps',
        layout: 'multi-step',
        steps: [
          { id: 'a', fields: ['score'] },
          { id: 'b', fields: ['comment'] },
        ],
        fields: [comment, nps],
      },
      []
    )
    expect(question).toMatchObject({ field: 'score', label: 'Score?' })
    expect('choices' in question ? question.choices.map((c) => c.value) : []).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ])
  })

  test('a radio gives its written options, by label', () => {
    const question = emailQuestionOf(
      {
        name: 'poll',
        fields: [
          {
            kind: 'standalone',
            name: 'slot',
            inputType: 'radio',
            options: [{ value: 'thursday', label: 'Thursday' }, { value: 'friday' }],
          },
        ],
      },
      []
    )
    expect('choices' in question ? question.choices : []).toEqual([
      { value: 'thursday', label: 'Thursday' },
      { value: 'friday', label: 'friday' },
    ])
  })

  test('a single-select column gives its options; a text field and eleven options are refused', () => {
    const select = emailQuestionOf(
      { name: 'f', fields: [{ kind: 'table-field', column: 'size' }] },
      [{ name: 'size', type: 'single-select', options: ['S', { value: 'M', label: 'Medium' }] }]
    )
    expect('choices' in select ? select.choices.map((c) => c.label) : []).toEqual(['S', 'Medium'])
    expect(emailQuestionOf({ name: 'f', fields: [comment] }, [])).toHaveProperty('refusal')
    const eleven = emailQuestionOf(
      {
        name: 'f',
        fields: [
          {
            kind: 'standalone',
            name: 'pick',
            inputType: 'select',
            options: Array.from({ length: 11 }, (_u, i) => ({ value: String(i) })),
          },
        ],
      },
      []
    )
    expect(eleven).toHaveProperty('refusal')
  })
})

describe('firstAnswerOf', () => {
  const poll = {
    name: 'poll',
    emailQuestion: { enabled: true },
    fields: [
      {
        kind: 'standalone',
        name: 'slot',
        inputType: 'radio',
        options: [{ value: 'thursday', label: 'Thursday' }],
      },
    ],
  }

  test('keeps a value the first question offers, with its label', () => {
    expect(firstAnswerOf(poll, [], 'thursday')).toEqual({
      field: 'slot',
      value: 'thursday',
      label: 'Thursday',
    })
  })

  test('ignores a value not offered, a missing one, and a form that has not opted in', () => {
    expect(firstAnswerOf(poll, [], '<b>x</b>')).toBeUndefined()
    expect(firstAnswerOf(poll, [], undefined)).toBeUndefined()
    expect(firstAnswerOf({ ...poll, emailQuestion: undefined }, [], 'thursday')).toBeUndefined()
  })
})
