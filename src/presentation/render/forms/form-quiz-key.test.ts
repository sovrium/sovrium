/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A quiz's answer key stays on the server: what a form serialises for the
 * browser (its resolved fields, which feed the page, the island props and the
 * step fragments, and the runtime config) carries no accepted answer, no
 * feedback sentence and no points value. This walks both and fails the day
 * either starts reading `quiz`.
 */

import { describe, expect, test } from 'bun:test'
import { resolveAllFields } from './form-field-resolver'
import { buildFormRuntimeConfig } from './form-runtime'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const SECRET = 'the north car park by gate seven'
const FEEDBACK = 'Lifts stop during a fire alarm.'

const form = {
  id: 1,
  name: 'fire-check',
  submitTo: { table: 'checks' },
  layout: 'multi-step',
  steps: [{ id: 'one', title: 'One', fields: ['exit', 'point', 'pick'] }],
  fields: [
    { kind: 'table-field', column: 'exit', label: 'Exit' },
    { kind: 'table-field', column: 'point', label: 'Point' },
    {
      kind: 'standalone',
      name: 'pick',
      inputType: 'radio',
      label: 'Pick',
      options: [{ value: 'a' }, { value: 'b' }],
    },
  ],
  endings: [
    {
      when: { field: '$score', operator: 'gte', value: 5 },
      onSuccess: { type: 'message', message: 'Passed: {{$score}}.' },
    },
  ],
  quiz: {
    questions: [
      { name: 'exit', correct: 'stairs', points: 977, feedback: { incorrect: FEEDBACK } },
      { name: 'point', correct: [SECRET], points: 313 },
      { name: 'pick', correct: 'b', feedback: { correct: FEEDBACK } },
    ],
    scoreColumn: 'score',
  },
} as unknown as Form

const app = {
  name: 'quiz-app',
  tables: [
    {
      id: 1,
      name: 'checks',
      fields: [
        { id: 1, name: 'exit', type: 'single-select', options: ['stairs', 'lift'] },
        { id: 2, name: 'point', type: 'single-line-text' },
        { id: 3, name: 'score', type: 'integer' },
      ],
    },
  ],
  forms: [form],
} as unknown as App

const expectNoKey = (serialised: string) => {
  expect(serialised).not.toContain(SECRET)
  expect(serialised).not.toContain(FEEDBACK)
  expect(serialised).not.toMatch(/977|313|"points"|"correct"|"quiz"/)
}

describe('a quiz form serialised for the browser', () => {
  test('its resolved fields carry no part of the key', () => {
    expectNoKey(JSON.stringify(resolveAllFields(app, form)))
  })

  test('its runtime config carries no part of the key', () => {
    expectNoKey(JSON.stringify(buildFormRuntimeConfig(form)))
  })
})
