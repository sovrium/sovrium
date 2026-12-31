/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormFieldGroupSchema } from './field-groups'

describe('FormFieldGroupSchema', () => {
  test('accepts a valid group with label and one field', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Personal Information',
      fields: ['name'],
    })
    expect(result.label).toBe('Personal Information')
    expect(result.fields).toEqual(['name'])
  })

  test('accepts a group with multiple fields', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Contact',
      fields: ['email', 'phone', 'address'],
    })
    expect(result.fields).toHaveLength(3)
  })

  test('accepts a line of guidance under the label, and refuses an empty one', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Billing',
      description: 'Where invoices are sent.',
      fields: ['billing_email'],
    })
    expect(result.description).toBe('Where invoices are sent.')
    expect(() =>
      Schema.decodeSync(FormFieldGroupSchema)({ label: 'Billing', description: '', fields: ['x'] })
    ).toThrow()
  })

  test('rejects an empty label', () => {
    expect(() =>
      Schema.decodeSync(FormFieldGroupSchema)({
        label: '',
        fields: ['name'],
      })
    ).toThrow()
  })

  test('rejects an empty fields array', () => {
    expect(() =>
      Schema.decodeSync(FormFieldGroupSchema)({
        label: 'Empty Group',
        fields: [],
      })
    ).toThrow()
  })

  test('rejects missing label', () => {
    expect(() => Schema.decodeUnknownSync(FormFieldGroupSchema)({ fields: ['name'] })).toThrow()
  })

  test('rejects missing fields', () => {
    expect(() => Schema.decodeUnknownSync(FormFieldGroupSchema)({ label: 'Group' })).toThrow()
  })

  test('accepts a group without visibleWhen (default)', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Personal',
      fields: ['name'],
    })
    expect(result.visibleWhen).toBeUndefined()
  })

  test('accepts a group with a valid visibleWhen rule', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Spouse details',
      fields: ['spouse_name', 'spouse_dob'],
      visibleWhen: { field: 'marital_status', operator: 'eq', value: 'married' },
    })
    expect(result.visibleWhen).toEqual({
      field: 'marital_status',
      operator: 'eq',
      value: 'married',
    })
  })

  test('accepts a visibleWhen rule with empty operator (no value required)', () => {
    const result = Schema.decodeSync(FormFieldGroupSchema)({
      label: 'Optional add-ons',
      fields: ['addon_1'],
      visibleWhen: { field: 'plan', operator: 'notEmpty' },
    })
    expect(result.visibleWhen?.operator).toBe('notEmpty')
  })

  test('rejects a visibleWhen rule with an unknown operator', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormFieldGroupSchema)({
        label: 'Group',
        fields: ['x'],
        visibleWhen: { field: 'y', operator: 'matches', value: 'z' },
      })
    ).toThrow()
  })

  test('rejects a visibleWhen rule with an empty field name', () => {
    expect(() =>
      Schema.decodeSync(FormFieldGroupSchema)({
        label: 'Group',
        fields: ['x'],
        visibleWhen: { field: '', operator: 'eq', value: 'z' },
      })
    ).toThrow()
  })
})
