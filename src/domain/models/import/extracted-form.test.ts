/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { extractedFormSchema } from './extracted-form'

/** Decoded with strict keys, as the report contract is read: an undeclared key is refused. */
const decode = (value: unknown): { readonly _tag: 'Success' | 'Failure' } => ({
  _tag: Schema.decodeUnknownResult(extractedFormSchema, { onExcessProperty: 'error' })(value)._tag,
})

const contact = {
  sourceId: '6a1f0c2e-91d4-7b3e-0c55-2f1e8a4d9b10',
  name: 'contact',
  fields: [
    { name: 'name', label: 'Your name', inputType: 'text', required: true },
    {
      name: 'email',
      label: 'Email',
      inputType: 'email',
      required: true,
      placeholder: 'you@company.example',
    },
    {
      name: 'topic',
      label: 'Topic',
      inputType: 'select',
      required: false,
      options: [
        { value: 'sales', label: 'Talk to sales' },
        { value: 'support', label: 'Get support' },
      ],
    },
    { name: 'message', inputType: 'textarea', required: false },
  ],
  method: 'post',
  redirect: '/thank-you',
  successMessage: 'Thank you! Your submission has been received!',
  errorMessage: 'Oops! Something went wrong while submitting the form.',
}

describe('extractedFormSchema', () => {
  test('decodes a Webflow contact form with its fields and messages', () => {
    expect(decode(contact)._tag).toBe('Success')
  })

  test('refuses a name that is not a form-name slug', () => {
    expect(decode({ ...contact, name: 'Contact Form' })._tag).toBe('Failure')
  })

  test('has nowhere to put response data', () => {
    expect(decode({ ...contact, responses: [{ email: 'a@b.example' }] })._tag).toBe('Failure')
  })

  test('refuses an input type outside the closed list', () => {
    const fields = [{ name: 'x', inputType: 'color', required: false }]
    expect(decode({ ...contact, fields })._tag).toBe('Failure')
  })
})
