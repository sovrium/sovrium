/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { deriveFilterBarFields } from './filter-bar-fields-from-service'

const FIELDS = [
  { name: 'customer', type: 'single-line-text', label: 'Customer' },
  { name: 'stage', type: 'single-select', options: ['new', { value: 'paid', label: 'Paid' }] },
  { name: 'total', type: 'number' },
  { name: 'placed', type: 'date' },
  { name: 'archived', type: 'checkbox' },
]

describe('deriveFilterBarFields', () => {
  test('offers the fields in declaration order, each with the kind its type implies', () => {
    expect(deriveFilterBarFields(FIELDS, () => true)).toEqual([
      { name: 'customer', label: 'Customer', kind: 'text' },
      {
        name: 'stage',
        kind: 'select',
        options: [{ value: 'new' }, { value: 'paid', label: 'Paid' }],
      },
      { name: 'total', kind: 'number' },
      { name: 'placed', kind: 'date' },
    ])
  })

  test('leaves out a field the reader may not read', () => {
    const names = deriveFilterBarFields(FIELDS, (name) => name !== 'total').map((f) => f.name)
    expect(names).toEqual(['customer', 'stage', 'placed'])
  })

  test('leaves out a type with no filter kind', () => {
    const names = deriveFilterBarFields(FIELDS, () => true).map((f) => f.name)
    expect(names).not.toContain('archived')
  })

  test('offers a many-to-one link as a choice among the related rows', () => {
    const link = {
      name: 'client',
      label: 'Client',
      type: 'relationship',
      relatedTable: 'clients',
      relationType: 'many-to-one',
      displayField: 'name',
    }
    expect(deriveFilterBarFields([link], () => true)).toEqual([
      {
        name: 'client',
        label: 'Client',
        kind: 'select',
        optionsSource: {
          table: 'clients',
          displayField: 'name',
          sort: [{ field: 'name', direction: 'asc' }],
        },
      },
    ])
  })

  test('leaves out a link that stores no column or names no display field', () => {
    const fields = [
      { name: 'quotes', type: 'relationship', relatedTable: 'quotes', relationType: 'one-to-many' },
      { name: 'owner', type: 'relationship', relatedTable: 'users', relationType: 'many-to-one' },
    ]
    expect(deriveFilterBarFields(fields, () => true)).toEqual([])
  })
})
