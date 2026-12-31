/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  validateRelationshipFieldReference,
  validateAllRollupFields,
} from './table-field-validation'

describe('validateRelationshipFieldReference', () => {
  const baseTable = {
    name: 'orders',
    fields: [
      { name: 'product', type: 'relationship', relatedTable: 'products' },
      { name: 'name', type: 'text' },
    ],
  }

  const productsTable = {
    name: 'products',
    fields: [
      { name: 'title', type: 'text' },
      { name: 'price', type: 'decimal' },
    ],
  }

  const tablesByName = new Map([
    ['orders', baseTable],
    ['products', productsTable],
  ])

  test('should return undefined for valid relationship reference', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_title',
      relationshipField: 'product',
      relatedField: 'title',
      tablesByName,
    })
    expect(result).toBeUndefined()
  })

  test('should error when relationshipField not found', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_title',
      relationshipField: 'nonexistent',
      relatedField: 'title',
      tablesByName,
    })
    expect(result).toBeDefined()
    expect(result?.error).toContain('not found')
  })

  test('should error when relationshipField is not a relationship type', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_title',
      relationshipField: 'name',
      relatedField: 'title',
      tablesByName,
    })
    expect(result).toBeDefined()
    expect(result?.error).toContain('must reference a relationship field')
  })

  test('should error when relatedField not found in related table', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_missing',
      relationshipField: 'product',
      relatedField: 'nonexistent',
      tablesByName,
    })
    expect(result).toBeDefined()
    expect(result?.error).toContain('not found in related table')
  })

  test('should allow "id" as relatedField (auto-generated)', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_id',
      relationshipField: 'product',
      relatedField: 'id',
      tablesByName,
    })
    expect(result).toBeUndefined()
  })

  test('should pass when relatedField is undefined', () => {
    const result = validateRelationshipFieldReference({
      table: baseTable,
      fieldName: 'lookup_field',
      relationshipField: 'product',
      relatedField: undefined,
      tablesByName,
    })
    expect(result).toBeUndefined()
  })
})

const sumOver = (
  relatedField: Readonly<{ type: string } & Record<string, unknown>>,
  aggregation = 'SUM'
) => {
  const tables = [
    {
      name: 'courses',
      fields: [
        { name: 'reviews', type: 'relationship', relatedTable: 'reviews' },
        {
          name: 'total',
          type: 'rollup',
          relationshipField: 'reviews',
          relatedField: 'value',
          aggregation,
        },
      ],
    },
    { name: 'reviews', fields: [{ name: 'value', ...relatedField }] },
  ]
  return validateAllRollupFields(tables, new Map(tables.map((t) => [t.name, t])))
}

describe('validateAllRollupFields', () => {
  test('should return undefined when no rollup fields exist', () => {
    const tables = [{ name: 'users', fields: [{ name: 'name', type: 'text' }] }]
    const tablesByName = new Map(tables.map((t) => [t.name, t]))
    const result = validateAllRollupFields(tables, tablesByName)
    expect(result).toBeUndefined()
  })

  test('should validate rollup aggregation compatibility', () => {
    const tables = [
      {
        name: 'orders',
        fields: [
          { name: 'items', type: 'relationship', relatedTable: 'items' },
          {
            name: 'total',
            type: 'rollup',
            relationshipField: 'items',
            relatedField: 'name',
            aggregation: 'sum',
          },
        ],
      },
      {
        name: 'items',
        fields: [{ name: 'name', type: 'text' }],
      },
    ]
    const tablesByName = new Map(tables.map((t) => [t.name, t]))
    const result = validateAllRollupFields(tables, tablesByName)
    expect(result).toBeDefined()
    expect(result?.error).toContain('incompatible')
  })

  test('should accept count aggregation on any field type', () => {
    const tables = [
      {
        name: 'orders',
        fields: [
          { name: 'items', type: 'relationship', relatedTable: 'items' },
          {
            name: 'item_count',
            type: 'rollup',
            relationshipField: 'items',
            relatedField: 'name',
            aggregation: 'count',
          },
        ],
      },
      {
        name: 'items',
        fields: [{ name: 'name', type: 'text' }],
      },
    ]
    const tablesByName = new Map(tables.map((t) => [t.name, t]))
    const result = validateAllRollupFields(tables, tablesByName)
    expect(result).toBeUndefined()
  })

  test('SUM and AVG accept number, rating and progress fields', () => {
    expect(sumOver({ type: 'number' })).toBeUndefined()
    expect(sumOver({ type: 'rating' }, 'AVG')).toBeUndefined()
    expect(sumOver({ type: 'progress' })).toBeUndefined()
  })

  test('SUM accepts a formula whose result is a number, not one whose result is text', () => {
    expect(
      sumOver({ type: 'formula', formula: 'hours * 60', resultType: 'number' })
    ).toBeUndefined()
    expect(sumOver({ type: 'formula', formula: 'name', resultType: 'string' })?.error).toContain(
      'incompatible'
    )
  })

  test('SUM refuses an autonumber: a sequence does not add up to anything', () => {
    expect(sumOver({ type: 'autonumber' })?.error).toContain('incompatible')
  })
})
