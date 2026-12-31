/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectTableReads,
  deriveAppIndexes,
  derivedIndexName,
  deriveTableIndexes,
  isStructuralIndexName,
  MAX_DERIVED_INDEXES,
  derivedIndexesHoldingTableNames,
  storedRelationNames,
  type DerivedIndexTable,
  type TableRead,
} from './derived-index-service'

const orderFields = [
  { name: 'reference', type: 'single-line-text' },
  { name: 'status', type: 'single-select' },
  { name: 'region', type: 'single-line-text' },
  { name: 'placed_at', type: 'datetime' },
  { name: 'total', type: 'decimal' },
  { name: 'note', type: 'long-text' },
  { name: 'tags', type: 'multi-select' },
  { name: 'secret', type: 'single-line-text', writeOnly: true },
  { name: 'customer', type: 'relationship', relatedTable: 'customers' },
]

const orders = { name: 'orders', fields: orderFields }

const read = (fields: Partial<TableRead>): TableRead => ({
  label: 'a read',
  equalities: [],
  ...fields,
})

const columnsOf = (reads: readonly TableRead[], table: DerivedIndexTable = orders) =>
  deriveTableIndexes(table, reads).wanted.map((index) => index.columns)

describe('collectTableReads', () => {
  test('reads a view: its equalities, its group, its first sort', () => {
    const reads = collectTableReads({
      tables: [
        {
          ...orders,
          views: [
            {
              id: 'open_orders',
              filters: {
                and: [
                  { field: 'status', operator: 'equals', value: 'open' },
                  { field: 'total', operator: 'greaterThan', value: 10 },
                  { or: [{ field: 'region', operator: 'equals', value: 'north' }] },
                ],
              },
              groupBy: { field: 'region' },
              sorts: [{ field: 'placed_at' }, { field: 'total' }],
            },
            { id: 'by_sql', query: 'SELECT 1' },
          ],
        },
      ],
    })
    expect(reads.get('orders')).toEqual([
      {
        label: 'view "open_orders"',
        equalities: ['status'],
        groupBy: 'region',
        sortBy: 'placed_at',
        range: 'total',
      },
    ])
  })

  test('reads the data sources bound to the table without a view, at any depth', () => {
    const reads = collectTableReads({
      tables: [orders],
      pages: [
        {
          name: 'north',
          components: [
            {
              type: 'section',
              children: [
                {
                  dataSource: {
                    table: 'orders',
                    filter: [{ field: 'region', operator: 'eq', value: 'north' }],
                    sort: [{ field: 'placed_at', direction: 'desc' }],
                  },
                },
                { dataSource: { table: 'orders', view: 'open_orders' } },
                { dataSource: { table: '$param.table' } },
              ],
            },
          ],
        },
        { name: 'order', dataSource: { table: 'orders', mode: 'single', param: 'reference' } },
      ],
    })
    expect(reads.get('orders')?.map((entry) => [entry.label, entry.equalities])).toEqual([
      ['a data source of page "north"', ['region']],
      ['a data source of page "order"', ['reference']],
    ])
  })

  test('reads each equality field of a row rule alone, skips or groups, and reads retention', () => {
    const reads = collectTableReads({
      tables: [
        {
          ...orders,
          rowLevelPermissions: {
            read: { when: { field: 'region', operator: 'in', value: ['north'] } },
            write: {
              when: {
                conditions: [
                  { field: 'status', operator: 'eq', value: 'open' },
                  { logic: 'or', conditions: [{ field: 'total', operator: 'eq', value: 1 }] },
                ],
              },
            },
          },
          retention: { days: 30 },
        },
      ],
    })
    expect(reads.get('orders')).toEqual([
      { label: 'the read row rule', equalities: ['region'] },
      { label: 'the write row rule', equalities: ['status'] },
      { label: 'retention', equalities: [], range: 'created_at' },
    ])
  })
})

describe('deriveTableIndexes', () => {
  test('orders a read: equalities, then the sort; the range only when nothing sorts or groups', () => {
    expect(
      columnsOf([read({ equalities: ['status'], sortBy: 'placed_at', range: 'total' })])
    ).toEqual([['status', 'placed_at']])
    expect(columnsOf([read({ range: 'total' })])).toEqual([['total']])
    expect(columnsOf([read({ groupBy: 'status', range: 'total' })])).toEqual([['status']])
  })

  test('an ineligible column ends the list, and at most three columns are kept', () => {
    expect(columnsOf([read({ equalities: ['region', 'note', 'status'] })])).toEqual([['region']])
    expect(columnsOf([read({ equalities: ['tags', 'status'] })])).toEqual([])
    expect(columnsOf([read({ equalities: ['secret'] })])).toEqual([])
    expect(columnsOf([read({ equalities: ['region.name'] })])).toEqual([])
    expect(
      columnsOf([read({ equalities: ['status', 'region', 'reference'], sortBy: 'placed_at' })])
    ).toEqual([['status', 'region', 'reference']])
  })

  test('a read an engine-made index leads gets none', () => {
    const table = {
      name: 'orders',
      fields: [{ name: 'reference', type: 'single-line-text', unique: true }, ...orderFields],
    }
    expect(columnsOf([read({ equalities: ['reference'] })], table)).toEqual([])
    expect(columnsOf([read({ equalities: ['customer'] })])).toEqual([])
    expect(columnsOf([read({ equalities: ['id'] })])).toEqual([])
    expect(columnsOf([read({ equalities: ['customer'], sortBy: 'placed_at' })])).toEqual([
      ['customer', 'placed_at'],
    ])
  })

  test('merges identical reads and folds a read another read leads into it', () => {
    const derived = deriveTableIndexes(orders, [
      read({ label: 'open', equalities: ['status'] }),
      read({ label: 'open orders', equalities: ['status'], sortBy: 'placed_at' }),
      read({ label: 'page', equalities: ['status'], sortBy: 'placed_at' }),
    ])
    expect(derived.wanted).toEqual([
      {
        name: 'sovrium_orders_status_placed_at',
        columns: ['status', 'placed_at'],
        reads: ['open orders', 'page', 'open'],
      },
    ])
  })

  test('keeps the indexes serving the most reads, ties by declaration, the rest overflowing', () => {
    const fields = Array.from({ length: 10 }, (_, position) => ({
      name: `f${position}`,
      type: 'single-line-text',
    }))
    const reads = [
      ...fields.map((field) => read({ label: field.name, equalities: [field.name] })),
      read({ label: 'again', equalities: ['f9'] }),
    ]
    const derived = deriveTableIndexes({ name: 'tickets', fields }, reads)
    expect(derived.wanted).toHaveLength(MAX_DERIVED_INDEXES)
    expect(derived.wanted[0]?.columns).toEqual(['f9'])
    expect(derived.overflow.map((index) => index.columns)).toEqual([['f7'], ['f8']])
  })
})

describe('derivedIndexName', () => {
  test('names the index after the sanitized table and its columns', () => {
    expect(derivedIndexName('Order Desk', ['status', 'placed_at'])).toBe(
      'sovrium_order_desk_status_placed_at'
    )
  })

  test('past 63 bytes, cuts the name and ends it with eight hex characters', () => {
    const name = derivedIndexName('a_rather_long_table_name_for_orders', [
      'customer_reference',
      'shipping_region',
      'placed_at',
    ])
    expect(name).toHaveLength(63)
    expect(name).toMatch(/^sovrium_a_rather_long_table_name_for_orders_customer_r_[0-9a-f]{8}$/)
    expect(derivedIndexName('a_rather_long_table_name_for_orders', ['x'])).not.toBe(name)
  })
})

describe('isStructuralIndexName', () => {
  const structuralFields = [
    ...orderFields,
    { name: 'number', type: 'autonumber' },
    { name: 'body', type: 'rich-text', fullTextSearch: true },
    { name: 'owner', type: 'user' },
    { name: 'watchers', type: 'user', allowMultiple: true },
    { name: 'lines', type: 'relationship', relatedTable: 'lines', relationType: 'one-to-many' },
    // A field whose name ends like an engine suffix, indexed by an earlier version.
    { name: 'vendor_fk', type: 'single-line-text' },
  ]
  test.each([
    ['orders_reference_key', true],
    ['idx_orders_deleted_at', true],
    ['idx_orders_customer_fk', true],
    ['idx_orders_owner_fk', true],
    ['idx_orders_number_unique', true],
    ['idx_orders_body_fulltext', true],
    ['uq_orders_a_b__0', true],
    ['idx_orders_status', false],
    ['hand_orders_total', false],
    // Suffixed like the engine's, but no current field gives the name.
    ['idx_orders_vendor_fk', false],
    ['idx_orders_retired_fk', false],
    ['idx_orders_watchers_fk', false],
    ['idx_orders_lines_fk', false],
    ['idx_orders_status_unique', false],
    ['idx_orders_note_fulltext', false],
  ] as const)('%s is structural: %s', (name, expected) => {
    expect(isStructuralIndexName(name, 'orders', structuralFields)).toBe(expected)
  })
})

/** A table of codes under `primaryKey`. */
const codes = (
  primaryKey: object,
  fields: readonly object[] = [{ name: 'code', type: 'single-line-text' }]
) => ({
  name: 'codes',
  fields,
  primaryKey,
})

describe('a read on id in a table keyed on other columns', () => {
  const byId = [read({ equalities: ['id'] })]

  test('derives nothing where a composite key leaves the table without an id column', () => {
    expect(columnsOf(byId, codes({ type: 'composite', fields: ['code'] }))).toEqual([])
  })

  test('derives nothing where the automatic id is the primary key, whatever field the key names', () => {
    // `field` does not move the key: the table keeps its automatic `id` primary key.
    expect(columnsOf(byId, codes({ type: 'uuid', field: 'code' }))).toEqual([])
    expect(
      columnsOf([read({ equalities: ['code'] })], codes({ type: 'uuid', field: 'code' }))
    ).toEqual([['code']])
  })

  test('still derives one over a declared id field the composite key leaves out', () => {
    expect(
      columnsOf(
        byId,
        codes({ type: 'composite', fields: ['code'] }, [
          { name: 'code', type: 'single-line-text' },
          { name: 'id', type: 'integer' },
        ])
      )
    ).toEqual([['id']])
  })
})

/** A table of single-line text fields, read by one view per entry of `reads`. */
const readBy = (name: string, fields: readonly string[], reads: readonly string[][]) => ({
  name,
  fields: fields.map((field) => ({ name: field, type: 'single-line-text' })),
  views: reads.map((columns, position) => ({
    id: `v${position}`,
    filters: { and: columns.map((field) => ({ field, operator: 'equals', value: 'x' })) },
  })),
})

describe('deriveAppIndexes', () => {
  test('derives every table of the app from its reads', () => {
    const derived = deriveAppIndexes({
      tables: [
        { ...orders, views: [{ id: 'v', filters: { field: 'region', operator: 'equals' } }] },
      ],
    })
    expect(derived.get('orders')?.wanted.map((index) => index.name)).toEqual([
      'sovrium_orders_region',
    ])
  })

  test('gives two indexes whose names read alike two different names, in one table', () => {
    const derived = deriveAppIndexes({
      tables: [readBy('t', ['a', 'b', 'a_b'], [['a_b'], ['a', 'b']])],
    })
    const names = derived.get('t')?.wanted.map((index) => index.name) ?? []
    expect(names[0]).toBe('sovrium_t_a_b')
    expect(names[1]).toMatch(/^sovrium_t_a_b_[0-9a-f]{8}$/)
  })

  test('gives two indexes whose names read alike two different names, across tables', () => {
    const derived = deriveAppIndexes({
      tables: [readBy('a', ['b_c'], [['b_c']]), readBy('a_b', ['c'], [['c']])],
    })
    expect(derived.get('a')?.wanted.map((index) => index.name)).toEqual(['sovrium_a_b_c'])
    expect(derived.get('a_b')?.wanted[0]?.name).toMatch(/^sovrium_a_b_c_[0-9a-f]{8}$/)
  })

  test('gives no derived index the name a table of the app takes', () => {
    const app = {
      tables: [
        readBy('orders', ['status'], [['status']]),
        {
          name: 'sovrium_orders_status',
          fields: [{ name: 'changed_to', type: 'single-line-text' }],
        },
        readBy('Sovrium Orders', ['region'], [['region']]),
        readBy('notes', ['base'], [['base']]),
        { name: 'sovrium_notes', fields: [] },
      ],
    }
    const derived = deriveAppIndexes(app)
    const names = [...derived.values()].flatMap((table) => table.wanted.map((index) => index.name))
    expect(derived.get('orders')?.wanted.map((index) => index.name)).toEqual([
      expect.stringMatching(/^sovrium_orders_status_[0-9a-f]{8}$/),
    ])
    // `notes` read on `base` would take `sovrium_notes_base`, where a view-drawn
    // `sovrium_notes` keeps its rows.
    expect(derived.get('notes')?.wanted[0]?.name).toMatch(/^sovrium_notes_base_[0-9a-f]{8}$/)
    const taken = storedRelationNames(app)
    expect(names.filter((name) => taken.has(name))).toEqual([])
    expect(names).toHaveLength(3)
  })

  test('names an index as usual beside a table an outside database holds', () => {
    const derived = deriveAppIndexes({
      tables: [
        readBy('orders', ['status'], [['status']]),
        { name: 'sovrium_orders_status', fields: [], source: { connection: 'crm' } },
      ],
    })
    expect(derived.get('orders')?.wanted.map((index) => index.name)).toEqual([
      'sovrium_orders_status',
    ])
  })

  test('derives nothing for a table whose rows live in an outside database', () => {
    const derived = deriveAppIndexes({
      tables: [{ ...readBy('remote', ['a'], [['a']]), source: { connection: 'crm' } }],
    })
    expect(derived.has('remote')).toBe(false)
  })
})

describe('derivedIndexesHoldingTableNames', () => {
  const app = {
    tables: [
      { name: 'orders', fields: [] },
      { name: 'sovrium_orders_status', fields: [] },
      { name: 'Sovrium Notes', fields: [] },
      { name: 'sovrium_remote', fields: [], source: { connection: 'crm' } },
    ],
  }

  test('selects only a derived index whose name a declared table takes', () => {
    expect(
      derivedIndexesHoldingTableNames(
        [
          'sovrium_orders_status',
          'sovrium_notes',
          'sovrium_notes_base',
          'sovrium_orders_region',
          'orders_status_key',
          'idx_orders_deleted_at',
          'sovrium_remote',
        ],
        app
      )
    ).toEqual(['sovrium_orders_status', 'sovrium_notes', 'sovrium_notes_base'])
  })

  test('never selects an index the engine did not derive, even under a table name', () => {
    expect(
      derivedIndexesHoldingTableNames(['orders', 'orders_base'], {
        tables: [{ name: 'orders', fields: [] }],
      })
    ).toEqual([])
  })
})
