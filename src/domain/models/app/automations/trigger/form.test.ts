/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormTriggerSchema } from './form'

describe('FormTriggerSchema', () => {
  test('accepts kebab-case form name', () => {
    const input = { type: 'form', form: 'contact-form' }
    const result = Schema.decodeUnknownSync(FormTriggerSchema)(input)
    expect(result.type).toBe('form')
    expect(result.form).toBe('contact-form')
  })

  test('accepts simple form name', () => {
    const input = { type: 'form', form: 'contact' }
    const result = Schema.decodeUnknownSync(FormTriggerSchema)(input)
    expect(result.form).toBe('contact')
  })

  test('rejects path-shaped value (HARD BREAK from old semantics)', () => {
    expect(() => Schema.decodeSync(FormTriggerSchema)({ type: 'form', form: '/contact' })).toThrow()
  })

  test('rejects nested path-shaped value', () => {
    expect(() =>
      Schema.decodeSync(FormTriggerSchema)({ type: 'form', form: '/pages/contact' })
    ).toThrow()
  })

  test('rejects empty form string', () => {
    expect(() => Schema.decodeSync(FormTriggerSchema)({ type: 'form', form: '' })).toThrow()
  })

  test('rejects missing form field', () => {
    expect(() => Schema.decodeUnknownSync(FormTriggerSchema)({ type: 'form' })).toThrow()
  })

  test('drops formId field (HARD BREAK: formId removed from schema)', () => {
    // Effect Schema struct decoding silently drops unknown properties. `formId`
    // is not part of the schema: any value attached to it is discarded and only
    // `form` (the kebab-case name) remains.
    const result = Schema.decodeUnknownSync(FormTriggerSchema)({
      type: 'form',
      form: 'contact',
      formId: 'main',
    })
    expect(result.form).toBe('contact')
    expect((result as { readonly formId?: string }).formId).toBeUndefined()
  })

  test('rejects form name with uppercase letters', () => {
    expect(() =>
      Schema.decodeSync(FormTriggerSchema)({ type: 'form', form: 'ContactForm' })
    ).toThrow()
  })
})
