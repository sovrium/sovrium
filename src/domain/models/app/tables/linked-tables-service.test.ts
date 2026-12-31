/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { linkedTablesOf } from './linked-tables-service'

const tables = [
  {
    name: 'companies',
    fields: [
      { type: 'single-line-text' },
      { name: 'deal', type: 'relationship', relatedTable: 'deals' },
      { type: 'rollup' },
      { name: 'lastDeal', type: 'relationship', relatedTable: 'deals' },
      { name: 'parent', type: 'relationship', relatedTable: 'companies' },
      { name: 'owner', type: 'relationship', relatedTable: 'staff' },
    ],
  },
  { name: 'notes', fields: [{ type: 'single-line-text' }] },
]

/** A reader who may not read the `staff` table, nor the `deal` field. */
const followsSome = (field: string, related: string): boolean =>
  related !== 'staff' && field !== 'deal'

describe('linkedTablesOf', () => {
  test('names each linked table once, never the table itself', () => {
    expect(linkedTablesOf(tables, 'companies')).toEqual(['deals', 'staff'])
  })

  test('names only the links the reader may follow: a readable field to a readable table', () => {
    expect(linkedTablesOf(tables, 'companies', followsSome)).toEqual(['deals'])
    expect(linkedTablesOf(tables, 'companies', () => false)).toEqual([])
  })

  test('a table linking nowhere, or unknown, reads only itself', () => {
    expect(linkedTablesOf(tables, 'notes')).toEqual([])
    expect(linkedTablesOf(tables, 'absent')).toEqual([])
    expect(linkedTablesOf(undefined, 'notes')).toEqual([])
  })
})
