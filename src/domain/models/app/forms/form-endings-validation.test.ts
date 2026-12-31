/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { refuseAnswerCopyRecipients, validateFormEndings } from './form-endings-validation'

const form = (extra: Record<string, unknown>) => ({
  name: 'tasting',
  submitTo: { table: 'feedback' },
  fields: [
    { kind: 'section' },
    { kind: 'table-field', column: 'guest_name' },
    { kind: 'table-field', column: 'email' },
    { kind: 'standalone', name: 'contact', inputType: 'email' },
  ],
  ...extra,
})

const ending = (when: unknown, onSuccess: unknown = { type: 'message', message: 'Hi.' }) => ({
  when,
  onSuccess,
})

describe('validateFormEndings', () => {
  test('accepts endings over the form fields, and a copy beside them names no question', () => {
    expect(
      validateFormEndings([
        form({
          endings: [ending({ or: [{ field: 'guest_name', operator: 'notEmpty' }] })],
          answerCopy: true,
        }),
        form({ answerCopy: true }),
      ])
    ).toBeUndefined()
  })

  test('refuses an ending naming what the form does not answer, by its position', () => {
    expect(
      validateFormEndings([
        form({
          endings: [
            ending({ field: 'guest_name', operator: 'notEmpty' }),
            ending({ field: 'Intro', operator: 'notEmpty' }),
          ],
        }),
      ])
    ).toMatch(/tasting[\s\S]*ending 2[\s\S]*"Intro"/)
  })

  test("refuses an ending whose success breaks the form's success rules", () => {
    expect(
      validateFormEndings([
        form({
          endings: [
            ending(
              { field: 'email', operator: 'notEmpty' },
              { type: 'successPage', title: 'T', close: true }
            ),
          ],
        }),
      ])
    ).toMatch(/tasting[\s\S]*ending 1[\s\S]*close/)
  })
})

describe('validateFormEndings and a quiz', () => {
  const byScore = ending(
    { field: '$score', operator: 'gte', value: 5 },
    { type: 'message', message: 'Passed: {{$score}}.' }
  )

  test('lets an ending test $score and print it on a quiz', () => {
    expect(
      validateFormEndings([form({ endings: [byScore], quiz: { questions: [] } })])
    ).toBeUndefined()
  })

  test('refuses $score in a condition or a message on a form without a quiz', () => {
    expect(validateFormEndings([form({ endings: [byScore] })])).toMatch(/tasting[\s\S]*\$score/)
    expect(
      validateFormEndings([
        form({ onSuccess: { type: 'message', message: 'You are {{$outcome}}.' } }),
      ])
    ).toMatch(/tasting[\s\S]*\$outcome/)
  })
})

describe('refuseAnswerCopyRecipients', () => {
  test('names each form whose copy still names a question, and nothing else', () => {
    const refusals = refuseAnswerCopyRecipients({
      forms: [
        { name: 'tasting', answerCopy: { emailField: 'email' } },
        { name: 'survey', answerCopy: true },
        { name: 'plain' },
      ],
    })
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toMatch(/tasting[\s\S]*answerCopy/)
    expect(refuseAnswerCopyRecipients({})).toEqual([])
    expect(refuseAnswerCopyRecipients(null)).toEqual([])
  })
})
