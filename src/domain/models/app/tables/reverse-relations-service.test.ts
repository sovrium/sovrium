/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { reverseRelationsOf } from './reverse-relations-service'

const TABLES = [
  {
    name: 'quotes',
    fields: [
      { name: 'reference', type: 'single-line-text' },
      { name: 'replaces', type: 'relationship', relatedTable: 'quotes' },
    ],
  },
  {
    name: 'site_visits',
    fields: [
      { name: 'quote', type: 'relationship', relatedTable: 'quotes' },
      { name: 'client', type: 'relationship', relatedTable: 'clients' },
    ],
  },
  {
    name: 'invoices',
    fields: [
      { name: 'quote', type: 'single-line-text', relatedTable: 'quotes' },
      { name: 'source_quote', type: 'relationship', relatedTable: 'quotes' },
      { name: 'final_quote', type: 'relationship', relatedTable: 'quotes' },
    ],
  },
]

describe('reverseRelationsOf', () => {
  test('lists every relationship of another table that points at the table, in declared order', () => {
    expect(reverseRelationsOf('quotes', TABLES)).toEqual([
      { table: 'site_visits', field: 'quote' },
      { table: 'invoices', field: 'source_quote' },
      { table: 'invoices', field: 'final_quote' },
    ])
  })

  test('leaves out a table linking to itself and a non-relationship field', () => {
    const tables = reverseRelationsOf('quotes', TABLES).map((relation) => relation.table)
    expect(tables).not.toContain('quotes')
    expect(reverseRelationsOf('quotes', TABLES)).not.toContainEqual({
      table: 'invoices',
      field: 'quote',
    })
  })

  test('answers nothing for a table nobody links to, or no tables', () => {
    expect(reverseRelationsOf('site_visits', TABLES)).toEqual([])
    expect(reverseRelationsOf('quotes', undefined)).toEqual([])
  })
})
