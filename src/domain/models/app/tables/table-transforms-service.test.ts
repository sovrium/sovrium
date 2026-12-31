/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  autoGenerateTableIds,
  detectCircularRelationships,
  detectCircularPermissionInheritance,
} from './table-transforms-service'

describe('autoGenerateTableIds', () => {
  test('should assign sequential IDs to tables without IDs', () => {
    const tables = [{ name: 'users' }, { name: 'posts' }]
    const result = autoGenerateTableIds(tables)
    expect(result).toEqual([
      { name: 'users', id: 1 },
      { name: 'posts', id: 2 },
    ])
  })

  test('should preserve existing numeric IDs', () => {
    const tables = [{ name: 'users', id: 5 }, { name: 'posts' }]
    const result = autoGenerateTableIds(tables)
    expect(result).toEqual([
      { name: 'users', id: 5 },
      { name: 'posts', id: 6 },
    ])
  })

  test('should continue from highest existing ID', () => {
    const tables = [{ name: 'a', id: 3 }, { name: 'b', id: 10 }, { name: 'c' }]
    const result = autoGenerateTableIds(tables)
    expect(result[2]).toEqual({ name: 'c', id: 11 })
  })

  test('should handle empty array', () => {
    const result = autoGenerateTableIds([])
    expect(result).toEqual([])
  })

  test('should handle all tables already having IDs', () => {
    const tables = [
      { name: 'a', id: 1 },
      { name: 'b', id: 2 },
    ]
    const result = autoGenerateTableIds(tables)
    expect(result).toEqual(tables)
  })
})

/** Two tables linking each other many-to-one, each link's `required` as given. */
const loopOf = (requiredA: boolean | undefined, requiredB: boolean | undefined) => [
  {
    name: 'A',
    fields: [
      {
        name: 'ref',
        type: 'relationship',
        relatedTable: 'B',
        relationType: 'many-to-one',
        ...(requiredA === undefined ? {} : { required: requiredA }),
      },
    ],
  },
  {
    name: 'B',
    fields: [
      {
        name: 'ref',
        type: 'relationship',
        relatedTable: 'A',
        relationType: 'many-to-one',
        ...(requiredB === undefined ? {} : { required: requiredB }),
      },
    ],
  },
]

describe('detectCircularRelationships', () => {
  test('should return empty array for tables without relationships', () => {
    const tables = [
      { name: 'users', fields: [{ name: 'name', type: 'text' }] },
      { name: 'posts', fields: [{ name: 'title', type: 'text' }] },
    ]
    const result = detectCircularRelationships(tables)
    expect(result).toEqual([])
  })

  test('should not flag self-referencing relationships', () => {
    const tables = [
      {
        name: 'employees',
        fields: [
          {
            name: 'manager',
            type: 'relationship',
            relatedTable: 'employees',
            relationType: 'many-to-one',
          },
        ],
      },
    ]
    const result = detectCircularRelationships(tables)
    expect(result).toEqual([])
  })

  test('should detect a direct circular dependency when every link is required: true', () => {
    const result = detectCircularRelationships(loopOf(true, true))
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
  })

  test('should not flag a loop whose links set no required key (missing = optional)', () => {
    expect(detectCircularRelationships(loopOf(undefined, undefined))).toEqual([])
  })

  test('should not flag a loop where only one link is required: true', () => {
    expect(detectCircularRelationships(loopOf(true, undefined))).toEqual([])
    expect(detectCircularRelationships(loopOf(undefined, true))).toEqual([])
  })

  test('should not flag optional relationships (required: false)', () => {
    const tables = [
      {
        name: 'A',
        fields: [
          {
            name: 'ref',
            type: 'relationship',
            relatedTable: 'B',
            relationType: 'many-to-one',
            required: false,
          },
        ],
      },
      {
        name: 'B',
        fields: [
          {
            name: 'ref',
            type: 'relationship',
            relatedTable: 'A',
            relationType: 'many-to-one',
            required: false,
          },
        ],
      },
    ]
    const result = detectCircularRelationships(tables)
    expect(result).toEqual([])
  })

  test('should return empty for acyclic relationships', () => {
    const tables = [
      {
        name: 'users',
        fields: [],
      },
      {
        name: 'posts',
        fields: [
          {
            name: 'author',
            type: 'relationship',
            relatedTable: 'users',
            relationType: 'many-to-one',
          },
        ],
      },
    ]
    const result = detectCircularRelationships(tables)
    expect(result).toEqual([])
  })
})

describe('detectCircularPermissionInheritance', () => {
  test('should return empty for tables without permission inheritance', () => {
    const tables = [{ name: 'users' }, { name: 'posts' }]
    const result = detectCircularPermissionInheritance(tables)
    expect(result).toEqual([])
  })

  test('should return empty for valid inheritance chain', () => {
    const tables = [
      { name: 'users', permissions: undefined },
      { name: 'posts', permissions: { inherit: 'users' } },
    ]
    const result = detectCircularPermissionInheritance(tables)
    expect(result).toEqual([])
  })

  test('should detect circular permission inheritance', () => {
    const tables = [
      { name: 'A', permissions: { inherit: 'B' } },
      { name: 'B', permissions: { inherit: 'A' } },
    ]
    const result = detectCircularPermissionInheritance(tables)
    expect(result.length).toBeGreaterThan(0)
    expect(result.includes('A')).toBe(true)
    expect(result.includes('B')).toBe(true)
  })
})
