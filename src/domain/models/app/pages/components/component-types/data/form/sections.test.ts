/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { formFields } from './fields'
import { FormSectionSchema, FormSectionsSchema } from './sections'

describe('FormSectionSchema', () => {
  test('should decode a section with a title, a description and its fields in order', () => {
    // GIVEN: the billing section of a client edit form
    const section = {
      title: 'Billing',
      description: 'Where invoices are sent.',
      fields: ['billing_email', 'billing_address'],
    } as const

    // WHEN: it is decoded
    const decoded = Schema.decodeSync(FormSectionSchema)(section)

    // THEN: every key survives, the field order included
    expect(decoded).toEqual(section)
  })

  test('should refuse a section without a title', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSectionSchema)({ fields: ['company_name'] })
    ).toThrow()
  })

  test('should refuse an empty title', () => {
    expect(() =>
      Schema.decodeSync(FormSectionSchema)({ title: '', fields: ['company_name'] })
    ).toThrow(/title must not be empty/)
  })

  test('should refuse a section that lists no field', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSectionSchema)({ title: 'Identity', fields: [] })
    ).toThrow()
  })

  test('should refuse a condition on a section — sections are layout only', () => {
    // GIVEN: a section carrying a visibleWhen, as a forms[] field group might
    const conditional = {
      title: 'Delivery',
      fields: ['shipping_address'],
      visibleWhen: { field: 'delivery', operator: 'eq', value: 'shipping' },
    }

    // WHEN / THEN: the key is unknown to a section and refused under the app
    // pipeline's options
    expect(() =>
      Schema.decodeUnknownSync(FormSectionSchema)(conditional, { onExcessProperty: 'error' })
    ).toThrow()
  })
})

describe('FormSectionsSchema', () => {
  test('should keep the sections in the order they are declared', () => {
    const decoded = Schema.decodeSync(FormSectionsSchema)([
      { title: 'Identity', fields: ['company_name', 'siret'] },
      { title: 'Billing', fields: ['billing_email'] },
    ])
    expect(decoded.map((section) => section.title)).toEqual(['Identity', 'Billing'])
  })

  test('should refuse an empty list of sections', () => {
    expect(() => Schema.decodeSync(FormSectionsSchema)([])).toThrow()
  })
})

describe('form sections key', () => {
  test('should be declared on the page form component', () => {
    expect(Object.keys(formFields)).toContain('sections')
  })

  test('should decode on a form component', () => {
    // GIVEN: the component fields of a page form, as one struct
    const FormComponentFields = Schema.Struct(formFields)

    // WHEN: an edit form declaring two sections is decoded
    const decoded = Schema.decodeUnknownSync(FormComponentFields)({
      type: 'form',
      dataSource: { table: 'clients', mode: 'single' },
      action: { type: 'crud', operation: 'update', table: 'clients' },
      sections: [
        { title: 'Identity', fields: ['company_name', 'siret'] },
        { title: 'Billing', fields: ['billing_email'] },
      ],
    })

    // THEN: the sections arrive as declared
    expect(decoded.sections?.map((section) => section.fields)).toEqual([
      ['company_name', 'siret'],
      ['billing_email'],
    ])
  })
})
