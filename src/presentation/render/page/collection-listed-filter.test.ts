/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withListedFilter, type ListedFilterGate } from './collection-listed-filter'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { DataSourceDb } from '@/presentation/render/resolve/data-source-contracts'

const app = {
  name: 'journal',
  tables: [
    {
      id: 1,
      name: 'articles',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' },
        { id: 2, name: 'topics', type: 'multi-select', options: ['law', 'tax'] },
        {
          id: 3,
          name: 'labels',
          type: 'relationship',
          relatedTable: 'labels',
          relationType: 'many-to-many',
        },
      ],
    },
    {
      id: 2,
      name: 'labels',
      permissions: { read: 'all' },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
    },
  ],
} as unknown as App

const pageFiltering = (field: string) =>
  ({
    path: '/articles/:slug',
    collection: {
      table: 'articles',
      slugField: 'slug',
      filter: [{ field, operator: 'neq', value: '5' }],
    },
  }) as unknown as Page

/** The gate over a list answering `rows`, with every filter it was read with. */
const gateFor = (page: Page, rows: readonly Readonly<Record<string, unknown>>[]) => {
  const asked: unknown[] = []
  const db = {
    fetchRecords: async (_table: string, options: { readonly filter?: unknown }) => {
      asked.push(options.filter)
      return rows
    },
    readReaderRows: async () => ({ admission: { kind: 'every-row' }, grants: new Map() }),
    readQueryMasks: async () => [],
  } as unknown as DataSourceDb
  return {
    gate: withListedFilter<ListedFilterGate>({}, { page, app, session: undefined, db }),
    asked,
  }
}

describe('withListedFilter on a many-to-many condition', () => {
  test('asks the visitor list about the one record, its links compared there', async () => {
    const { gate, asked } = gateFor(pageFiltering('labels'), [{ id: 1, slug: 'a' }])
    expect(gate.linksJudged).toBe(true)
    expect(await gate.rowLevelReadCheck?.({ id: 1 })).toBe(true)
    expect(asked[0]).toEqual([
      {
        field: 'labels',
        operator: 'matchesLinkedRecords',
        value: expect.objectContaining({ operator: 'notEquals', ids: ['5'] }),
      },
      { field: 'id', operator: 'in', value: ['1'] },
    ])
  })

  test('refuses the record that list leaves out', async () => {
    const { gate } = gateFor(pageFiltering('labels'), [])
    expect(await gate.rowLevelReadCheck?.({ id: 1 })).toBe(false)
  })

  test('reads nothing for a condition the stored record answers', async () => {
    const { gate, asked } = gateFor(pageFiltering('topics'), [])
    expect(gate.linksJudged).toBeUndefined()
    expect(await gate.rowLevelReadCheck?.({ id: 1 })).toBe(true)
    expect(asked).toEqual([])
  })
})
