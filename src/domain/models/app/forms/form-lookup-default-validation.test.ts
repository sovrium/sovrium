/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormLookupDefaults } from './form-lookup-default-validation'

const tables = [
  { name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] },
  {
    name: 'time_entries',
    fields: [
      { name: 'hours', type: 'decimal' },
      { name: 'product', type: 'relationship', relatedTable: 'products' },
    ],
  },
]

const lookup = (table: string, field: string) => ({
  lookup: { table, where: { field, operator: 'eq', value: 'Temps' } },
})

const formWith = (column: string, defaultValue: unknown) => [
  {
    name: 'log-time',
    submitTo: { table: 'time_entries' },
    fields: [{ kind: 'table-field', column, defaultValue }],
  },
]

describe('validateFormLookupDefaults', () => {
  test('accepts a lookup on a relationship column naming its related table', () => {
    expect(
      validateFormLookupDefaults(formWith('product', lookup('products', 'name')), tables)
    ).toBeUndefined()
    expect(
      validateFormLookupDefaults(formWith('product', lookup('products', 'id')), tables)
    ).toBeUndefined()
  })

  test('refuses a lookup naming another table, naming the field and the right table', () => {
    expect(
      validateFormLookupDefaults(formWith('product', lookup('time_entries', 'hours')), tables)
    ).toMatch(/'product'.*lookup.*'products'/)
  })

  test('refuses a lookup on a column that is not a relationship', () => {
    expect(
      validateFormLookupDefaults(formWith('hours', lookup('products', 'name')), tables)
    ).toMatch(/'hours'.*lookup.*relationship/)
  })

  test('refuses a condition on a field the related table does not have', () => {
    expect(
      validateFormLookupDefaults(formWith('product', lookup('products', 'label')), tables)
    ).toMatch(/'label'.*'products'/)
  })

  test('ignores a literal default', () => {
    expect(validateFormLookupDefaults(formWith('product', 102), tables)).toBeUndefined()
  })
})
