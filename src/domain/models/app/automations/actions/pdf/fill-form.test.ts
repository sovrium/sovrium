/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { PdfFillFormActionSchema } from './fill-form'

describe('PdfFillFormActionSchema', () => {
  const decode = Schema.decodeUnknownSync(PdfFillFormActionSchema)
  const base = { name: 'fillOnboarding', type: 'pdf', operator: 'fillForm' } as const
  const file = { asset: 'forms/onboarding.pdf' }
  const output = { filename: 'onboarding.pdf' }

  test('decodes a map of text, number, checkbox, choice and multiple-choice values', () => {
    const action = decode({
      ...base,
      props: {
        file,
        fields: {
          client_name: '{{trigger.data.name}}',
          seats: 12,
          accepts_terms: true,
          plan: 'Pro',
          modules: ['CRM', 'Invoicing'],
        },
        flatten: true,
        output,
      },
    })
    expect(action.props.flatten).toBe(true)
  })

  test('decodes one template resolving to the whole map', () => {
    const action = decode({ ...base, props: { file, fields: '{{steps.answers.result}}', output } })
    expect(action.props.fields).toBe('{{steps.answers.result}}')
  })

  test('refuses a value that is an object', () => {
    expect(() =>
      decode({ ...base, props: { file, fields: { client_name: { first: 'Ada' } }, output } })
    ).toThrow()
  })
})
