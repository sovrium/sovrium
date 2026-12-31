/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tablesBehindRecordOf } from './tables-behind-record-service'
import type { App } from '@/domain/models/app'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })
const link = (id: number, name: string, relatedTable: string, relationType = 'many-to-one') => ({
  ...{ id, name, type: 'relationship', relatedTable, relationType },
})
const sum = (id: number, name: string, relationshipField: string, relatedField: string) => ({
  ...{ id, name, type: 'rollup', relationshipField, relatedField, aggregation: 'SUM' },
})

/**
 * An invoice adds up its lines (each priced from its product) and its payments,
 * counts its reminders, copies its client's name, and subtracts the invoices
 * that correct it. The client also adds up its quotes, which no invoice shows.
 */
const app = {
  name: 'billing',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        link(1, 'client', 'clients'),
        link(2, 'owner', 'staff'),
        link(3, 'lines', 'lines', 'one-to-many'),
        link(4, 'payments', 'payments', 'one-to-many'),
        link(5, 'reminders', 'reminders', 'one-to-many'),
        sum(6, 'total', 'lines', 'price'),
        sum(7, 'paid', 'payments', 'amount'),
        { id: 8, name: 'left', type: 'formula', formula: 'total - paid', resultType: 'number' },
        { id: 9, name: 'reminded', type: 'count', relationshipField: 'reminders' },
        {
          ...{ id: 10, name: 'client_name', type: 'lookup' },
          ...{ relationshipField: 'client', relatedField: 'name' },
        },
      ],
    },
    {
      id: 2,
      name: 'clients',
      fields: [
        text(1, 'name'),
        link(2, 'quotes', 'quotes', 'one-to-many'),
        sum(3, 'quoted', 'quotes', 'amount'),
      ],
    },
    { id: 3, name: 'staff', fields: [text(1, 'name')] },
    {
      id: 4,
      name: 'lines',
      fields: [
        link(1, 'invoice', 'invoices'),
        link(2, 'product', 'products'),
        { id: 3, name: 'quantity', type: 'integer' },
        {
          ...{ id: 4, name: 'unit_price', type: 'lookup' },
          ...{ relationshipField: 'product', relatedField: 'price' },
        },
        {
          ...{ id: 5, name: 'price', type: 'formula' },
          ...{ formula: 'quantity * unit_price', resultType: 'number' },
        },
      ],
    },
    { id: 5, name: 'products', fields: [{ id: 1, name: 'price', type: 'integer' }] },
    {
      id: 6,
      name: 'payments',
      fields: [link(1, 'invoice', 'invoices'), { id: 2, name: 'amount', type: 'integer' }],
    },
    { id: 7, name: 'reminders', fields: [link(1, 'invoice', 'invoices')] },
    { id: 8, name: 'quotes', fields: [link(1, 'client', 'clients')] },
    {
      id: 9,
      name: 'folders',
      fields: [
        link(1, 'parent', 'folders'),
        link(2, 'children', 'folders', 'one-to-many'),
        { id: 3, name: 'child_count', type: 'count', relationshipField: 'children' },
      ],
    },
    {
      id: 10,
      name: 'projects',
      fields: [
        link(1, 'invoices', 'invoices', 'one-to-many'),
        {
          ...{ id: 2, name: 'unpaid', type: 'count', relationshipField: 'invoices' },
          filters: { and: [{ field: 'paid', operator: 'equals', value: 0 }] },
        },
      ],
    },
  ],
} as unknown as App

describe('tablesBehindRecordOf', () => {
  test('names the table behind each lookup, rollup and count, through what it reads there', () => {
    expect(tablesBehindRecordOf(app, 'invoices')).toEqual([
      'lines',
      'products',
      'payments',
      'reminders',
      'clients',
    ])
  })

  test('names neither a table merely linked to nor one behind a value the record does not read', () => {
    const behind = tablesBehindRecordOf(app, 'invoices')
    expect(behind).not.toContain('staff')
    expect(behind).not.toContain('quotes')
  })

  test('names the table itself when a value is computed from its other records', () => {
    expect(tablesBehindRecordOf(app, 'folders')).toEqual(['folders'])
  })

  test('follows a field the filter of a value compares', () => {
    expect(tablesBehindRecordOf(app, 'projects')).toEqual(['invoices', 'payments'])
  })

  test('goes no further through a value the reader may not follow', () => {
    expect(
      tablesBehindRecordOf(app, 'invoices', (_, { lookup }) => lookup !== 'unit_price')
    ).toEqual(['lines', 'payments', 'reminders', 'clients'])
    expect(tablesBehindRecordOf(app, 'invoices', () => false)).toEqual([])
  })

  test('names nothing for a table computing nothing, or one the app does not declare', () => {
    expect(tablesBehindRecordOf(app, 'staff')).toEqual([])
    expect(tablesBehindRecordOf(app, 'ghosts')).toEqual([])
  })
})
