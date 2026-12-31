/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { groupFieldsIntoSections } from './sections-service'

const fields = [
  { name: 'company_name' },
  { name: 'siret' },
  { name: 'billing_email' },
  { name: 'notes' },
] as const

describe('groupFieldsIntoSections', () => {
  test('should return every field as the rest when the form has no sections', () => {
    expect(groupFieldsIntoSections(fields, undefined)).toEqual({ sections: [], rest: fields })
  })

  test('should put each listed field in its section, in the order the section lists them', () => {
    const grouped = groupFieldsIntoSections(fields, [
      { title: 'Identity', fields: ['siret', 'company_name'] },
      { title: 'Billing', description: 'Where invoices are sent.', fields: ['billing_email'] },
    ])
    expect(grouped.sections).toEqual([
      { title: 'Identity', fields: [{ name: 'siret' }, { name: 'company_name' }] },
      {
        title: 'Billing',
        description: 'Where invoices are sent.',
        fields: [{ name: 'billing_email' }],
      },
    ])
    expect(grouped.rest).toEqual([{ name: 'notes' }])
  })

  test('should match names with the form folding and skip a name the form does not draw', () => {
    const grouped = groupFieldsIntoSections(fields, [
      { title: 'Billing', fields: ['billingEmail', 'vat_number'] },
    ])
    expect(grouped.sections[0]?.fields).toEqual([{ name: 'billing_email' }])
  })

  test('should give a field listed twice to the first section only', () => {
    const grouped = groupFieldsIntoSections(fields, [
      { title: 'A', fields: ['notes'] },
      { title: 'B', fields: ['notes', 'siret'] },
    ])
    expect(grouped.sections.map((s) => s.fields)).toEqual([
      [{ name: 'notes' }],
      [{ name: 'siret' }],
    ])
  })
})
