/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import {
  commonFieldProps,
  FormFieldAutocompleteSchema,
  FormQuestionWidthSchema,
  FormRecordAudioSchema,
  isAutofillDetail,
} from './form-field-props'

// commonFieldProps is a property bag spread into per-kind field schemas.
// Wrap it in a Struct to exercise decoding behavior in isolation.
const TestSchema = Schema.Struct({ ...commonFieldProps })

describe('commonFieldProps', () => {
  it('decodes an empty object (all props optional)', () => {
    expect(Schema.decodeSync(TestSchema)({})).toEqual({})
  })

  it('decodes display props (label, placeholder, helpText)', () => {
    const result = Schema.decodeSync(TestSchema)({
      label: 'Email',
      placeholder: 'you@example.com',
      helpText: 'We never share your email',
    })
    expect(result.label).toBe('Email')
    expect(result.placeholder).toBe('you@example.com')
    expect(result.helpText).toBe('We never share your email')
  })

  it('decodes boolean state flags', () => {
    const result = Schema.decodeSync(TestSchema)({
      required: true,
      readOnly: false,
      hidden: true,
    })
    expect(result.required).toBe(true)
    expect(result.readOnly).toBe(false)
    expect(result.hidden).toBe(true)
  })

  it.each([
    ['hello', 'string'],
    [42, 'number'],
    [true, 'boolean'],
  ])('decodes a %s defaultValue (%s)', (defaultValue) => {
    const result = Schema.decodeSync(TestSchema)({ defaultValue })
    expect(result.defaultValue).toEqual(defaultValue)
  })

  it('decodes nested visibleWhen / requiredWhen rules', () => {
    const rule = { field: 'role', operator: 'eq' as const, value: 'admin' }
    const result = Schema.decodeSync(TestSchema)({
      visibleWhen: rule,
      requiredWhen: rule,
    })
    expect(result.visibleWhen).toEqual(rule)
    expect(result.requiredWhen).toEqual(rule)
  })

  it('declares no disabledWhen: a hosted form field never applied it, and it is removed', () => {
    expect(Object.hasOwn(commonFieldProps, 'disabledWhen')).toBe(false)
  })

  it('rejects a non-boolean for required', () => {
    expect(() => Schema.decodeUnknownSync(TestSchema)({ required: 'yes' })).toThrow()
  })

  it('rejects an invalid visibleWhen rule', () => {
    expect(() =>
      Schema.decodeUnknownSync(TestSchema)({
        visibleWhen: { field: 'role', operator: 'unknownOp', value: 'admin' },
      })
    ).toThrow()
  })
})

describe('FormRecordAudioSchema', () => {
  const decode = Schema.decodeUnknownSync(FormRecordAudioSchema)

  it('accepts a cap between one second and two hours', () => {
    expect(decode({ maxDurationSeconds: 1 })).toEqual({ maxDurationSeconds: 1 })
    expect(decode({ maxDurationSeconds: 7200 })).toEqual({ maxDurationSeconds: 7200 })
  })

  it('rejects a cap outside the range or a fractional one', () => {
    expect(() => decode({ maxDurationSeconds: 0 })).toThrow()
    expect(() => decode({ maxDurationSeconds: 7201 })).toThrow()
    expect(() => decode({ maxDurationSeconds: 1.5 })).toThrow()
  })
})

describe('isAutofillDetail', () => {
  it('accepts on and off alone', () => {
    expect(isAutofillDetail('off')).toBe(true)
    expect(isAutofillDetail('on')).toBe(true)
  })

  it('accepts a field name, with a section, a mode and a trailing webauthn', () => {
    expect(isAutofillDetail('given-name')).toBe(true)
    expect(isAutofillDetail('shipping postal-code')).toBe(true)
    expect(isAutofillDetail('section-guest billing street-address')).toBe(true)
    expect(isAutofillDetail('username webauthn')).toBe(true)
  })

  it('accepts a contact hint before a contact field name only', () => {
    expect(isAutofillDetail('work email')).toBe(true)
    expect(isAutofillDetail('mobile tel')).toBe(true)
    expect(isAutofillDetail('work organization')).toBe(false)
  })

  it('compares case-insensitively', () => {
    expect(isAutofillDetail('Email')).toBe(true)
  })

  it('refuses a misspelt token, a bare section, a reordered detail and on/off in a detail', () => {
    expect(isAutofillDetail('e-mail')).toBe(false)
    expect(isAutofillDetail('section-')).toBe(false)
    expect(isAutofillDetail('postal-code shipping')).toBe(false)
    expect(isAutofillDetail('shipping off')).toBe(false)
    expect(isAutofillDetail('')).toBe(false)
  })
})

describe('FormFieldAutocompleteSchema', () => {
  const decode = Schema.decodeUnknownSync(FormFieldAutocompleteSchema)

  it('decodes a standard autofill detail unchanged', () => {
    expect(decode('organization')).toBe('organization')
    expect(decode('off')).toBe('off')
  })

  it('leaves the grammar to the app-level check, which names the form and field', () => {
    expect(decode('e-mail')).toBe('e-mail')
  })
})

describe('FormQuestionWidthSchema', () => {
  it('accepts the whole row, a half, a third and two thirds', () => {
    const decode = Schema.decodeSync(FormQuestionWidthSchema)
    expect(['full', 'half', 'third', 'two-thirds'].map((width) => decode(width as never))).toEqual([
      'full',
      'half',
      'third',
      'two-thirds',
    ])
  })

  it('refuses a width that is not one of the four', () => {
    expect(() => Schema.decodeSync(FormQuestionWidthSchema)('quarter' as never)).toThrow()
  })
})
