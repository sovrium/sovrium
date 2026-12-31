/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectSeedTableEdges, resolveSeedTableOrder, type LinkAwareTable } from './table-order'

const scopeOf = (tables: readonly LinkAwareTable[]): ReadonlySet<string> =>
  new Set(tables.map((table) => table.name))

/**
 * The CRM template's real shape, trimmed to the fields that create edges:
 * contacts and deals each point at companies; tasks points at deals.
 */
const CRM_TABLES: readonly LinkAwareTable[] = [
  { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
  {
    name: 'contacts',
    fields: [
      { name: 'name', type: 'single-line-text' },
      {
        name: 'company',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-one',
      },
    ],
  },
  {
    name: 'deals',
    fields: [
      { name: 'name', type: 'single-line-text' },
      {
        name: 'company',
        type: 'relationship',
        relatedTable: 'companies',
        relationType: 'many-to-one',
      },
    ],
  },
  {
    name: 'tasks',
    fields: [
      { name: 'deal', type: 'relationship', relatedTable: 'deals', relationType: 'many-to-one' },
    ],
  },
]

describe('collectSeedTableEdges', () => {
  test('derives one edge per owning relationship field', () => {
    const edges = collectSeedTableEdges(CRM_TABLES, scopeOf(CRM_TABLES))
    expect(edges).toEqual([
      { from: 'contacts', to: 'companies', viaField: 'company' },
      { from: 'deals', to: 'companies', viaField: 'company' },
      { from: 'tasks', to: 'deals', viaField: 'deal' },
    ])
  })

  test('one-to-many produces NO edge — the foreign key lives on the child', () => {
    // `companies.contacts: one-to-many` plus `contacts.company: many-to-one` is
    // ONE relationship declared from both ends. Counting both directions would
    // report the most ordinary schema in the catalog as a cycle.
    const tables: readonly LinkAwareTable[] = [
      {
        name: 'companies',
        fields: [
          {
            name: 'contacts',
            type: 'relationship',
            relatedTable: 'contacts',
            relationType: 'one-to-many',
          },
        ],
      },
      {
        name: 'contacts',
        fields: [
          {
            name: 'company',
            type: 'relationship',
            relatedTable: 'companies',
            relationType: 'many-to-one',
          },
        ],
      },
    ]
    const edges = collectSeedTableEdges(tables, scopeOf(tables))
    expect(edges).toEqual([{ from: 'contacts', to: 'companies', viaField: 'company' }])

    const order = resolveSeedTableOrder(['companies', 'contacts'], edges)
    expect(order).toEqual({ ok: true, order: ['companies', 'contacts'] })
  })

  test('one-to-one produces an edge and many-to-many does not: junction rows are written after every table', () => {
    const tables: readonly LinkAwareTable[] = [
      { name: 'tags', fields: [] },
      { name: 'profiles', fields: [] },
      {
        name: 'articles',
        fields: [
          {
            name: 'tags',
            type: 'relationship',
            relatedTable: 'tags',
            relationType: 'many-to-many',
          },
          {
            name: 'profile',
            type: 'relationship',
            relatedTable: 'profiles',
            relationType: 'one-to-one',
          },
        ],
      },
    ]
    const edges = collectSeedTableEdges(tables, scopeOf(tables))
    expect(edges.map((edge) => edge.to)).toEqual(['profiles'])
  })

  test('a many-to-many on one table and a many-to-one back from the other is not a cycle', () => {
    const tables: readonly LinkAwareTable[] = [
      {
        name: 'jobs',
        fields: [
          {
            name: 'apps',
            type: 'relationship',
            relatedTable: 'apps',
            relationType: 'many-to-many',
          },
        ],
      },
      {
        name: 'apps',
        fields: [
          { name: 'job', type: 'relationship', relatedTable: 'jobs', relationType: 'many-to-one' },
        ],
      },
    ]
    const edges = collectSeedTableEdges(tables, scopeOf(tables))
    expect(resolveSeedTableOrder(['jobs', 'apps'], edges)).toEqual({
      ok: true,
      order: ['jobs', 'apps'],
    })
  })

  test('two tables each holding a many-to-one to the other are still a cycle', () => {
    const tables: readonly LinkAwareTable[] = [
      {
        name: 'orders',
        fields: [
          {
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
          },
        ],
      },
      {
        name: 'invoices',
        fields: [
          {
            name: 'order',
            type: 'relationship',
            relatedTable: 'orders',
            relationType: 'many-to-one',
          },
        ],
      },
    ]
    const edges = collectSeedTableEdges(tables, scopeOf(tables))
    expect(resolveSeedTableOrder(['orders', 'invoices'], edges).ok).toBe(false)
  })

  test('relationType defaults to many-to-one when omitted', () => {
    const tables: readonly LinkAwareTable[] = [
      { name: 'companies', fields: [] },
      {
        name: 'contacts',
        fields: [{ name: 'company', type: 'relationship', relatedTable: 'companies' }],
      },
    ]
    expect(collectSeedTableEdges(tables, scopeOf(tables))).toEqual([
      { from: 'contacts', to: 'companies', viaField: 'company' },
    ])
  })

  test('lookup and rollup fields are not links and produce no edge', () => {
    const tables: readonly LinkAwareTable[] = [
      { name: 'companies', fields: [] },
      {
        name: 'deals',
        fields: [
          { name: 'company_name', type: 'lookup', relatedTable: 'companies' },
          { name: 'company_total', type: 'rollup', relatedTable: 'companies' },
        ],
      },
    ]
    expect(collectSeedTableEdges(tables, scopeOf(tables))).toEqual([])
  })

  test('a self-edge is dropped — table ordering cannot resolve a row-level dependency', () => {
    const tables: readonly LinkAwareTable[] = [
      {
        name: 'contacts',
        fields: [
          {
            name: 'manager',
            type: 'relationship',
            relatedTable: 'contacts',
            relationType: 'many-to-one',
          },
        ],
      },
    ]
    expect(collectSeedTableEdges(tables, scopeOf(tables))).toEqual([])
    expect(resolveSeedTableOrder(['contacts'], [])).toEqual({ ok: true, order: ['contacts'] })
  })

  test('edges pointing outside the seeded scope are dropped', () => {
    // `sovrium seed --table deals` must not demand that `companies` be ordered,
    // because nobody asked for `companies` to be written at all.
    const edges = collectSeedTableEdges(CRM_TABLES, new Set(['deals', 'tasks']))
    expect(edges).toEqual([{ from: 'tasks', to: 'deals', viaField: 'deal' }])
  })
})

describe('resolveSeedTableOrder', () => {
  test('orders parents before children', () => {
    const edges = collectSeedTableEdges(CRM_TABLES, scopeOf(CRM_TABLES))
    const result = resolveSeedTableOrder(['tasks', 'deals', 'contacts', 'companies'], edges)
    expect(result).toEqual({
      ok: true,
      order: ['companies', 'contacts', 'deals', 'tasks'],
    })
  })

  test('is deterministic regardless of input order', () => {
    const edges = collectSeedTableEdges(CRM_TABLES, scopeOf(CRM_TABLES))
    const a = resolveSeedTableOrder(['tasks', 'contacts', 'companies', 'deals'], edges)
    const b = resolveSeedTableOrder(['companies', 'deals', 'tasks', 'contacts'], edges)
    expect(a).toEqual(b)
  })

  test('independent tables are ordered alphabetically, not arbitrarily', () => {
    // Determinism is what makes an order-dependent failure reproducible in a
    // step that runs unattended.
    expect(resolveSeedTableOrder(['zebra', 'alpha', 'mango'], [])).toEqual({
      ok: true,
      order: ['alpha', 'mango', 'zebra'],
    })
  })

  test('an empty set is a valid, empty order', () => {
    expect(resolveSeedTableOrder([], [])).toEqual({ ok: true, order: [] })
  })

  test('a two-table cycle is REFUSED and names the cycle and the closing field', () => {
    const edges = [
      { from: 'orders', to: 'invoices', viaField: 'invoice' },
      { from: 'invoices', to: 'orders', viaField: 'order' },
    ]
    const result = resolveSeedTableOrder(['orders', 'invoices'], edges)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.cycle[0]).toBe(result.cycle[result.cycle.length - 1])
      expect(new Set(result.cycle)).toEqual(new Set(['invoices', 'orders']))
      expect(['invoice', 'order']).toContain(result.viaField)
    }
  })

  test('a three-table cycle is REFUSED', () => {
    const edges = [
      { from: 'a', to: 'b', viaField: 'toB' },
      { from: 'b', to: 'c', viaField: 'toC' },
      { from: 'c', to: 'a', viaField: 'toA' },
    ]
    const result = resolveSeedTableOrder(['a', 'b', 'c'], edges)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(new Set(result.cycle)).toEqual(new Set(['a', 'b', 'c']))
    }
  })

  test('a cycle is refused even when acyclic tables exist alongside it', () => {
    const edges = [
      { from: 'orders', to: 'invoices', viaField: 'invoice' },
      { from: 'invoices', to: 'orders', viaField: 'order' },
    ]
    const result = resolveSeedTableOrder(['companies', 'orders', 'invoices'], edges)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      // `companies` sorts first and is orderable, but a partial success would
      // insert some rows and report a green exit code.
      expect(result.cycle).not.toContain('companies')
    }
  })
})
