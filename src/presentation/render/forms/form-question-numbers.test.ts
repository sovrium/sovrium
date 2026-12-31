/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  conditionValuesOf,
  type FieldValue,
} from '@/domain/models/app/forms/visible-when-evaluator'
import { questionNumbersFromOf, withQuestionNumbers } from './form-question-numbers'
import type { ResolvedFormField } from './form-resolved-field'
import type { Form } from '@/domain/models/app/forms'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

const resolved = (name: string, extra: Partial<ResolvedFormField> = {}): ResolvedFormField =>
  ({
    name,
    inputElement: 'input',
    htmlInputType: 'text',
    label: name,
    placeholder: '',
    helpText: '',
    required: false,
    hidden: false,
    ...extra,
  }) as ResolvedFormField

const form = (extra: Record<string, unknown>): Form =>
  ({
    id: 1,
    name: 'survey',
    title: 'Survey',
    submitTo: { table: 'answers' },
    display: { questionNumbers: true },
    fields: [
      { kind: 'table-field', column: 'team' },
      { kind: 'table-field', column: 'shift' },
      { kind: 'calculation', name: 'total', formula: '1' },
      { kind: 'standalone', name: 'idea', inputType: 'text' },
    ],
    ...extra,
  }) as unknown as Form

describe('withQuestionNumbers', () => {
  test('numbers the questions shown in drawn order, a hidden one keeping the slot it would take', () => {
    const fields = [
      resolved('team'),
      resolved('shift', { conditionHidden: true }),
      resolved('total', { readOnly: true }),
      resolved('idea'),
    ]
    expect(withQuestionNumbers(form({}), fields, answers({})).map((f) => f.questionNumber)).toEqual(
      [1, -2, undefined, 2]
    )
  })

  test('leaves a form that does not number its questions unchanged', () => {
    const fields = [resolved('team')]
    expect(withQuestionNumbers(form({ display: {} }), fields, answers({}))).toBe(fields)
  })

  test('counts across the steps of the path, and a step starts where the one before ended', () => {
    const stepped = form({
      layout: 'multi-step',
      steps: [
        { id: 'one', fields: ['team', 'shift'] },
        { id: 'two', fields: ['idea'] },
      ],
    })
    const numbered = withQuestionNumbers(
      stepped,
      [resolved('team'), resolved('shift'), resolved('idea')],
      answers({})
    )
    expect(numbered.map((f) => f.questionNumber)).toEqual([1, 2, 3])
    expect(questionNumbersFromOf(numbered.filter((f) => f.name === 'idea'))).toBe(2)
    expect(questionNumbersFromOf([resolved('x')])).toBeUndefined()
  })
})
