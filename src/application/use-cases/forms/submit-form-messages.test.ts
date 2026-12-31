/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldRequiredMessageForReader, requiredMessageForReader } from './submit-form-messages'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  name: 'registration',
  submitTo: { table: 'attendees' },
  fields: [
    { kind: 'standalone', name: 'first_name', inputType: 'short-text', label: 'First name' },
    {
      kind: 'standalone',
      name: 'workshop',
      inputType: 'radio',
      options: [{ value: 'ws-sql', label: 'SQL for product people' }],
    },
    {
      kind: 'standalone',
      name: 'diet',
      inputType: 'long-text',
      label: 'Thanks, {{first_name}}. Food at {{workshop}}?',
    },
    { kind: 'table-field', column: 'email' },
    { kind: 'table-field', column: 'phone', label: 'Phone' },
    {
      kind: 'standalone',
      name: 'priorities',
      inputType: 'ranking',
      label: 'What matters most?',
      options: [{ value: 'price' }, { value: 'speed' }],
    },
  ],
} as unknown as Form

const reader = { app: { name: 'rivercode' } as App, lang: undefined }

describe('requiredMessageForReader', () => {
  test('names the field by its label, each recalled answer in place as text', () => {
    expect(
      requiredMessageForReader(reader, form, 'diet', {
        first_name: '<b>Amara</b>',
        workshop: 'ws-sql',
      })
    ).toBe('Thanks, <b>Amara</b>. Food at SQL for product people? is required')
  })

  test('prints nothing for an answer not posted, and reads only own keys', () => {
    expect(requiredMessageForReader(reader, form, 'diet', Object.create({ first_name: 'x' }))).toBe(
      'Thanks, . Food at ? is required'
    )
  })

  test('falls back to the submit name when the field has no label', () => {
    expect(requiredMessageForReader(reader, form, 'email', {})).toBe('email is required')
  })
})

describe('fieldRequiredMessageForReader', () => {
  test('says the field is required, the label above already naming it', () => {
    expect(fieldRequiredMessageForReader(reader, form, 'phone')).toBe('This field is required')
  })

  test('a ranking left as it is reads the same sentence as its refusal', () => {
    const sentence = fieldRequiredMessageForReader(reader, form, 'priorities')
    expect(sentence).toBe('Put these in your order, or tick Keep this order.')
    expect(requiredMessageForReader(reader, form, 'priorities', {})).toBe(sentence)
  })
})
