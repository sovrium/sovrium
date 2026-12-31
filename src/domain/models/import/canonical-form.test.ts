/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CanonicalFormSchema } from './canonical-form'

const decode = Schema.decodeUnknownResult(CanonicalFormSchema)

const eventSignup = {
  tool: 'typeform',
  sourceId: 'Xk2pQa',
  title: 'Harbour Days 2026 sign-up',
  questions: [
    {
      sourceId: 'q1',
      ref: 'full_name',
      title: 'Your name',
      sourceType: 'short_text',
      required: true,
    },
    {
      sourceId: 'q2',
      title: 'Will you join the dinner?',
      sourceType: 'yes_no',
      required: true,
    },
    {
      sourceId: 'q3',
      title: 'Dietary needs',
      sourceType: 'multiple_choice',
      required: false,
      allowMultiple: true,
      choices: [{ label: 'Vegetarian' }, { label: 'Gluten-free' }],
    },
  ],
  pages: [],
  rules: [
    {
      kind: 'jump',
      when: { combinator: 'and', rules: [{ left: 'q2', operator: 'is', right: false }] },
      target: 'thankyou',
      raw: { type: 'field', ref: 'q2' },
    },
  ],
  hiddenFields: ['utm_source'],
  thankYou: { title: 'See you in Brest', message: 'Your seat is booked.' },
  definitionInferred: false,
  responses: [
    {
      sourceId: 'r_3fd1',
      submittedAt: '2026-09-02T14:05:00Z',
      answers: { q1: 'Ahmed Benali', q2: true, q3: ['Vegetarian'] },
      hidden: { utm_source: 'newsletter' },
    },
  ],
}

describe('CanonicalFormSchema', () => {
  test('decodes a Typeform form with a logic jump, a hidden field and a response', () => {
    expect(decode(eventSignup)._tag).toBe('Success')
  })

  test('decodes a responses-only form whose definition was inferred', () => {
    const inferred = {
      ...eventSignup,
      tool: 'microsoft-forms',
      rules: [],
      definitionInferred: true,
    }
    expect(decode(inferred)._tag).toBe('Success')
  })

  test('refuses a response with no source id', () => {
    const responses = [{ ...eventSignup.responses[0], sourceId: '' }]
    expect(decode({ ...eventSignup, responses })._tag).toBe('Failure')
  })
})
