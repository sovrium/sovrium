/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormFieldSchema } from './field'
import { QuestionRefFieldStruct } from './question-ref'

describe('QuestionRefFieldStruct', () => {
  test('accepts a reference with its local required and visibleWhen', () => {
    expect(
      Schema.decodeSync(QuestionRefFieldStruct)({
        kind: 'question-ref',
        form: 'patient-intake',
        field: 'allergies',
        required: true,
        visibleWhen: { field: 'reason', operator: 'eq', value: 'injection' },
      })
    ).toMatchObject({ form: 'patient-intake', field: 'allergies', required: true })
  })

  test('refuses an empty form or field name', () => {
    expect(() =>
      Schema.decodeSync(QuestionRefFieldStruct)({
        kind: 'question-ref',
        form: '',
        field: 'a',
      })
    ).toThrow()
    expect(() =>
      Schema.decodeSync(QuestionRefFieldStruct)({
        kind: 'question-ref',
        form: 'a',
        field: '',
      })
    ).toThrow()
  })
})

describe('FormFieldSchema and a question reference', () => {
  test('a reference that reaches the decode is refused: it is expanded before', () => {
    expect(() =>
      Schema.decodeSync(FormFieldSchema)({
        kind: 'question-ref',
        form: 'patient-intake',
        field: 'allergies',
      })
    ).toThrow(/replaced by its home question/)
  })
})
