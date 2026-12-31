/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllFormSections } from './sections-validation'

const tables = [
  {
    name: 'clients',
    fields: [{ name: 'company_name' }, { name: 'billing_email' }, { name: 'notes' }],
  },
]

const appWith = (form: Record<string, unknown>) => ({
  tables,
  pages: [{ name: 'edit', components: [{ type: 'container', children: [form] }] }],
})

const boundForm = (sections: unknown) => ({
  type: 'form',
  dataSource: { table: 'clients', mode: 'single' },
  sections,
})

describe('validateAllFormSections', () => {
  test('should accept sections naming columns of the bound table, each once', () => {
    const app = appWith(
      boundForm([
        { title: 'Identity', fields: ['company_name'] },
        { title: 'Billing', fields: ['billingEmail'] },
      ])
    )
    expect(validateAllFormSections(app)).toBe(true)
  })

  test('should refuse a field the form does not draw, naming the section and the field', () => {
    const app = appWith(boundForm([{ title: 'Billing', fields: ['billing_email', 'vat_number'] }]))
    const result = validateAllFormSections(app)
    expect(result).toContain("'Billing'")
    expect(result).toContain("'vat_number'")
  })

  test('should read the form fields[] rather than the table when the form declares one', () => {
    const app = appWith({
      ...boundForm([{ title: 'Notes', fields: ['notes'] }]),
      fields: [{ field: 'company_name' }],
    })
    expect(validateAllFormSections(app)).toContain("'notes'")
  })

  test('should refuse a field listed in two sections, naming the field', () => {
    const app = appWith(
      boundForm([
        { title: 'Identity', fields: ['billing_email'] },
        { title: 'Billing', fields: ['billing_email'] },
      ])
    )
    const result = validateAllFormSections(app)
    expect(result).toContain("'billing_email'")
    expect(result).toContain('two form sections')
  })

  test('should leave a form bound to an undeclared table to another validator', () => {
    const app = appWith({
      ...boundForm([{ title: 'X', fields: ['x'] }]),
      dataSource: { table: 'nope' },
    })
    expect(validateAllFormSections(app)).toBe(true)
  })

  test('should accept an app without pages', () => {
    expect(validateAllFormSections({ tables })).toBe(true)
  })
})
