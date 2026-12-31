/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateQuestionnaires } from './questionnaire-validation'

const app = (questionnaire: unknown) => ({
  forms: [
    {
      name: 'quiz',
      fields: [
        { kind: 'table-field', column: 'team_size' },
        { kind: 'standalone', name: 'note' },
      ],
    },
  ],
  pages: [{ name: 'p', path: '/', components: [questionnaire] }],
})

const choices = [{ value: 'a', label: 'A' }]

describe('validateQuestionnaires', () => {
  test('a questionnaire over its form’s fields passes', () => {
    expect(
      validateQuestionnaires(
        app({
          type: 'questionnaire',
          formRef: 'quiz',
          items: [
            { name: 'team_size', prompt: 'Q', choices },
            { name: 'note', prompt: 'Q', input: { label: 'Note' } },
          ],
        })
      )
    ).toEqual([])
  })

  test('an unknown form is refused, naming it', () => {
    const [message] = validateQuestionnaires(
      app({
        type: 'questionnaire',
        formRef: 'survey',
        items: [{ name: 'x', prompt: 'Q', choices }],
      })
    )
    expect(message).toContain('survey')
  })

  test('an item outside the form, and an item with nothing to answer, are refused by name', () => {
    const messages = validateQuestionnaires(
      app({
        type: 'questionnaire',
        formRef: 'quiz',
        items: [
          { name: 'referral_source', prompt: 'Q', choices },
          { name: 'note', prompt: 'Q' },
        ],
      })
    )
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain('referral_source')
    expect(messages[1]).toContain('neither `choices` nor an `input`')
  })
})
