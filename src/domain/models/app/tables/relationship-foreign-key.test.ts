/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findForeignKeyCandidates,
  formatForeignKeyResolutionError,
  resolveRelationshipForeignKey,
  type RelationshipTableLike,
} from './relationship-foreign-key'

const stockMovements: RelationshipTableLike = {
  name: 'stock_movements',
  fields: [
    { name: 'units', type: 'integer' },
    {
      name: 'product_id',
      type: 'relationship',
      relatedTable: 'products',
      relationType: 'many-to-one',
    },
  ],
}

const shipments: RelationshipTableLike = {
  name: 'shipments',
  fields: [
    { name: 'reference', type: 'single-line-text' },
    {
      name: 'origin_warehouse',
      type: 'relationship',
      relatedTable: 'warehouses',
      relationType: 'many-to-one',
    },
    {
      name: 'destination_warehouse',
      type: 'relationship',
      relatedTable: 'warehouses',
      relationType: 'many-to-one',
    },
  ],
}

describe('findForeignKeyCandidates', () => {
  test('finds the single relationship pointing back at the parent', () => {
    expect(findForeignKeyCandidates(stockMovements, 'products')).toEqual(['product_id'])
  })

  test('finds every relationship pointing back at the parent', () => {
    expect(findForeignKeyCandidates(shipments, 'warehouses')).toEqual([
      'origin_warehouse',
      'destination_warehouse',
    ])
  })

  test('ignores relationships pointing at another table', () => {
    expect(findForeignKeyCandidates(stockMovements, 'warehouses')).toEqual([])
  })

  test('ignores collection-side relations, which put no column on the child', () => {
    const child: RelationshipTableLike = {
      name: 'lines',
      fields: [
        {
          name: 'sublines',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'one-to-many',
        },
        {
          name: 'tags',
          type: 'relationship',
          relatedTable: 'orders',
          relationType: 'many-to-many',
        },
      ],
    }
    expect(findForeignKeyCandidates(child, 'orders')).toEqual([])
  })

  test('treats an undeclared direction as a column-bearing relation', () => {
    const child: RelationshipTableLike = {
      name: 'lines',
      fields: [{ name: 'order_id', type: 'relationship', relatedTable: 'orders' }],
    }
    expect(findForeignKeyCandidates(child, 'orders')).toEqual(['order_id'])
  })

  test('answers empty for an unknown or field-less table', () => {
    expect(findForeignKeyCandidates(undefined, 'products')).toEqual([])
    expect(findForeignKeyCandidates({ name: 'empty' }, 'products')).toEqual([])
  })
})

describe('resolveRelationshipForeignKey', () => {
  test('an explicit foreignKey wins over any inferable candidate', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'outbound',
          type: 'relationship',
          relatedTable: 'shipments',
          relationType: 'one-to-many',
          foreignKey: 'origin_warehouse',
        },
        parentTableName: 'warehouses',
        childTable: shipments,
      })
    ).toEqual({ resolved: true, column: 'origin_warehouse' })
  })

  test('reciprocalField is used when no foreignKey is declared', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'movements',
          type: 'relationship',
          relatedTable: 'stock_movements',
          relationType: 'one-to-many',
          reciprocalField: 'product_id',
        },
        parentTableName: 'products',
        childTable: stockMovements,
      })
    ).toEqual({ resolved: true, column: 'product_id' })
  })

  test('a many-to-one relationship field IS the foreign-key column', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'supplier',
          type: 'relationship',
          relatedTable: 'suppliers',
          relationType: 'many-to-one',
        },
        parentTableName: 'products',
        childTable: undefined,
      })
    ).toEqual({ resolved: true, column: 'supplier' })
  })

  test('infers the sole candidate for a one-to-many declaring neither', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'movements',
          type: 'relationship',
          relatedTable: 'stock_movements',
          relationType: 'one-to-many',
        },
        parentTableName: 'products',
        childTable: stockMovements,
      })
    ).toEqual({ resolved: true, column: 'product_id' })
  })

  test('reports every candidate when the child references the parent twice', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'shipments',
          type: 'relationship',
          relatedTable: 'shipments',
          relationType: 'one-to-many',
        },
        parentTableName: 'warehouses',
        childTable: shipments,
      })
    ).toEqual({ resolved: false, candidates: ['origin_warehouse', 'destination_warehouse'] })
  })

  test('reports no candidates when the child never references the parent', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'movements',
          type: 'relationship',
          relatedTable: 'stock_movements',
          relationType: 'one-to-many',
        },
        parentTableName: 'warehouses',
        childTable: stockMovements,
      })
    ).toEqual({ resolved: false, candidates: [] })
  })

  test('keeps the historical field-name answer when the child table is out of scope', () => {
    expect(
      resolveRelationshipForeignKey({
        relationshipField: {
          name: 'movements',
          type: 'relationship',
          relatedTable: 'stock_movements',
          relationType: 'one-to-many',
        },
        parentTableName: 'products',
        childTable: undefined,
      })
    ).toEqual({ resolved: true, column: 'movements' })
  })
})

describe('formatForeignKeyResolutionError', () => {
  test('names every candidate when the foreign key is ambiguous', () => {
    const message = formatForeignKeyResolutionError({
      parentTableName: 'warehouses',
      computedFieldName: 'shipment_count',
      relationshipFieldName: 'shipments',
      childTableName: 'shipments',
      candidates: ['origin_warehouse', 'destination_warehouse'],
    })

    expect(message).toContain('origin_warehouse')
    expect(message).toContain('destination_warehouse')
    expect(message).toContain('foreignKey')
    expect(message).toContain('shipment_count')
  })

  test('explains the missing back-reference when there are no candidates', () => {
    const message = formatForeignKeyResolutionError({
      parentTableName: 'warehouses',
      computedFieldName: 'shipment_count',
      relationshipFieldName: 'shipments',
      childTableName: 'shipments',
      candidates: [],
    })

    expect(message).toContain('no relationship back')
    expect(message).toContain('foreignKey')
  })
})
