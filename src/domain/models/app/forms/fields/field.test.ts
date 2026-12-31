/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  CalculationFieldSchema,
  FormFieldSchema,
  SectionFieldSchema,
  SignatureFieldSchema,
  StandaloneFieldSchema,
  TableBoundFieldSchema,
} from '.'

describe('TableBoundFieldSchema', () => {
  test('accepts minimal table-field', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'email',
    })
    expect(result.kind).toBe('table-field')
    expect(result.column).toBe('email')
  })

  test('accepts table-field with display overrides', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'email',
      label: 'Work email',
      placeholder: 'name@company.example',
      required: true,
    })
    expect(result.label).toBe('Work email')
  })

  test('rejects table-field without column', () => {
    expect(() => Schema.decodeUnknownSync(TableBoundFieldSchema)({ kind: 'table-field' })).toThrow()
  })
})

describe('StandaloneFieldSchema', () => {
  test('accepts minimal standalone short-text field', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'message',
      inputType: 'short-text',
    })
    expect(result.inputType).toBe('short-text')
  })

  test('accepts select field with options', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'priority',
      inputType: 'select',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
    })
    expect(result.options?.length).toBe(2)
  })

  test('rejects unknown inputType', () => {
    expect(() =>
      Schema.decodeUnknownSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'x',
        inputType: 'rocket-science',
      })
    ).toThrow()
  })

  test('rejects standalone field without name', () => {
    expect(() =>
      Schema.decodeUnknownSync(StandaloneFieldSchema)({
        kind: 'standalone',
        inputType: 'short-text',
      })
    ).toThrow()
  })
})

describe('CalculationFieldSchema', () => {
  test('accepts calculation field with formula', () => {
    const result = Schema.decodeSync(CalculationFieldSchema)({
      kind: 'calculation',
      name: 'total',
      formula: '{{multiply quantity price}}',
      format: 'currency',
    })
    expect(result.formula).toBe('{{multiply quantity price}}')
  })

  test('rejects calculation field without formula', () => {
    expect(() =>
      Schema.decodeUnknownSync(CalculationFieldSchema)({
        kind: 'calculation',
        name: 'total',
      })
    ).toThrow()
  })
})

describe('SectionFieldSchema', () => {
  test('accepts section divider with heading and description', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({
      kind: 'section',
      heading: 'Personal Information',
      description: 'Tell us a bit about yourself.',
    })
    expect(result.heading).toBe('Personal Information')
  })

  test('accepts empty section', () => {
    const result = Schema.decodeSync(SectionFieldSchema)({ kind: 'section' })
    expect(result.kind).toBe('section')
  })
})

describe('SignatureFieldSchema', () => {
  test('accepts signature field', () => {
    const result = Schema.decodeSync(SignatureFieldSchema)({
      kind: 'signature',
      name: 'signature',
      label: 'Sign here',
      required: true,
    })
    expect(result.label).toBe('Sign here')
  })
})

describe('FormFieldSchema (union)', () => {
  test('accepts each kind via union', () => {
    expect(Schema.decodeSync(FormFieldSchema)({ kind: 'table-field', column: 'email' }).kind).toBe(
      'table-field'
    )
    expect(
      Schema.decodeSync(FormFieldSchema)({
        kind: 'standalone',
        name: 'x',
        inputType: 'email',
      }).kind
    ).toBe('standalone')
    expect(Schema.decodeSync(FormFieldSchema)({ kind: 'section' }).kind).toBe('section')
  })

  test('rejects unknown kind', () => {
    expect(() => Schema.decodeUnknownSync(FormFieldSchema)({ kind: 'rocket' })).toThrow()
  })
})
