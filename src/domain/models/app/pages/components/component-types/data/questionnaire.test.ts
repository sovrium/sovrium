/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { QuestionnaireTypeLiteral, questionnaireFields } from './questionnaire'

const item = { name: 'team_size', prompt: 'How many?', choices: [{ value: '1', label: 'One' }] }

describe('questionnaire', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(questionnaireFields))

  test('the literal is questionnaire', () => {
    expect(Schema.decodeSync(QuestionnaireTypeLiteral)('questionnaire')).toBe('questionnaire')
  })

  test('formRef and at least one item are required', () => {
    expect(() => decode({ items: [item] })).toThrow()
    expect(() => decode({ formRef: 'quiz', items: [] })).toThrow()
    expect(decode({ formRef: 'quiz', items: [item] }).items).toHaveLength(1)
  })

  test('an item takes choices, a typed input, and its flags', () => {
    const decoded = decode({
      formRef: 'quiz',
      items: [
        { ...item, multiple: true, shortcuts: true },
        { name: 'note', prompt: 'Anything else?', required: false, input: { label: 'Note' } },
      ],
    })
    expect(decoded.items[1]?.input?.label).toBe('Note')
    expect(() => decode({ formRef: 'quiz', items: [{ ...item, choices: [] }] })).toThrow()
  })
})
