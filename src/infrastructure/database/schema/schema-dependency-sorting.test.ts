/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  detectCircularDependenciesWithOptionalFK,
  sortTablesByViewDependencies,
} from './schema-dependency-sorting'
import type { Table } from '@/domain/models/app/tables'

const counted = { name: 'rental_count', type: 'count', relationshipField: 'rentals' }

const tablesOf = (tables: readonly unknown[]): readonly Table[] => tables as readonly Table[]

const link = (name: string, relatedTable: string, relationType: string) => ({
  name,
  type: 'relationship',
  relatedTable,
  relationType,
})

const orderOf = (tables: readonly unknown[]) =>
  sortTablesByViewDependencies(tablesOf(tables)).map((table) => table.name)

describe('detectCircularDependenciesWithOptionalFK', () => {
  test('flags two tables whose optional many-to-one links point at each other', () => {
    const tables = tablesOf([
      {
        id: 1,
        name: 'a',
        fields: [
          {
            id: 1,
            name: 'b',
            type: 'relationship',
            relatedTable: 'b',
            relationType: 'many-to-one',
          },
        ],
      },
      {
        id: 2,
        name: 'b',
        fields: [
          {
            id: 1,
            name: 'a',
            type: 'relationship',
            relatedTable: 'a',
            relationType: 'many-to-one',
          },
        ],
      },
    ])
    expect(Array.from(detectCircularDependenciesWithOptionalFK(tables)).sort()).toEqual(['a', 'b'])
  })

  test('does not flag a many-to-one whose only way back is its own one-to-many inverse', () => {
    const tables = tablesOf([
      {
        id: 1,
        name: 'entries',
        fields: [
          {
            id: 1,
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
          },
        ],
      },
      {
        id: 2,
        name: 'invoices',
        fields: [
          {
            id: 1,
            name: 'entries',
            type: 'relationship',
            relatedTable: 'entries',
            relationType: 'one-to-many',
            foreignKey: 'invoice',
          },
        ],
      },
    ])
    expect(detectCircularDependenciesWithOptionalFK(tables).size).toBe(0)
  })

  test('does not flag a loop whose links all say required: true', () => {
    const tables = tablesOf([
      {
        id: 1,
        name: 'a',
        fields: [
          {
            id: 1,
            name: 'b',
            type: 'relationship',
            relatedTable: 'b',
            relationType: 'many-to-one',
            required: true,
          },
        ],
      },
      {
        id: 2,
        name: 'b',
        fields: [
          {
            id: 1,
            name: 'a',
            type: 'relationship',
            relatedTable: 'a',
            relationType: 'many-to-one',
            required: true,
          },
        ],
      },
    ])
    expect(detectCircularDependenciesWithOptionalFK(tables).size).toBe(0)
  })
})

describe('sortTablesByViewDependencies', () => {
  /** Customers sum a computed field of their rentals. */
  const customers = {
    name: 'customers',
    fields: [
      { name: 'name', type: 'single-line-text' },
      link('rentals', 'rentals', 'one-to-many'),
      {
        name: 'owed',
        type: 'rollup',
        relationshipField: 'rentals',
        relatedField: 'left_to_pay',
        aggregation: 'sum',
      },
    ],
  }
  /** Rentals copy `copied` from their customer, and compute what is left to pay. */
  const rentals = (copied: string, filters?: unknown) => ({
    name: 'rentals',
    fields: [
      { name: 'price', type: 'integer' },
      link('customer', 'customers', 'many-to-one'),
      {
        name: 'copied',
        type: 'lookup',
        relationshipField: 'customer',
        relatedField: copied,
        ...(filters === undefined ? {} : { filters }),
      },
      { name: 'left_to_pay', type: 'formula', formula: 'price - copied' },
    ],
  })
  test('puts the table whose view is read first, though it copies a stored column back', () => {
    expect(orderOf([customers, rentals('name')])).toEqual(['rentals', 'customers'])
    expect(orderOf([rentals('name'), customers])).toEqual(['rentals', 'customers'])
  })

  test('still orders by a lookup of a computed field, and by a filtered one', () => {
    const people = { name: 'customers', fields: [...customers.fields.slice(0, 2), counted] }
    expect(orderOf([rentals('rental_count'), people])).toEqual(['customers', 'rentals'])
    const filters = { field: 'name', operator: 'equals', value: 'Atelier Brume' }
    expect(orderOf([rentals('name', filters), people])).toEqual(['customers', 'rentals'])
  })

  test('keeps the input order of views that read only stored rows', () => {
    const people = { name: 'customers', fields: [...customers.fields.slice(0, 2), counted] }
    expect(orderOf([rentals('name'), people])).toEqual(['rentals', 'customers'])
    expect(orderOf([people, rentals('name')])).toEqual(['customers', 'rentals'])
  })
})
