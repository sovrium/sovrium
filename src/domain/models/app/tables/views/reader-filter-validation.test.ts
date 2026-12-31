/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { filtersNameReader, readerFilterRefusal } from './reader-filter-validation'

describe('filtersNameReader', () => {
  test('a condition comparing to a scalar reference names the reader', () => {
    expect(
      filtersNameReader({ field: 'owner', operator: 'equals', value: '$currentUser.id' })
    ).toBe(true)
  })

  test('a list entry naming the reader names the reader', () => {
    expect(
      filtersNameReader({ field: 'owner', operator: 'in', value: ['team', '$currentUser.email'] })
    ).toBe(true)
  })

  test('the typed reference object names the reader', () => {
    expect(
      filtersNameReader({
        field: 'owner',
        operator: 'equals',
        value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
      })
    ).toBe(true)
  })

  test('a reference nested in and / or groups names the reader', () => {
    expect(
      filtersNameReader({
        and: [
          { field: 'status', operator: 'equals', value: 'approved' },
          { or: [{ field: 'email', operator: 'equals', value: '$currentUser.email' }] },
        ],
      })
    ).toBe(true)
  })

  test('a value naming the reader in a spelling the engine does not resolve names the reader', () => {
    for (const value of [
      '$CurrentUser.id',
      ' $currentUser.email',
      '$currentuser',
      '$currentUser.nme',
    ]) {
      expect(filtersNameReader({ field: 'owner', operator: 'equals', value }), value).toBe(true)
    }
  })

  test('literal values and value-less conditions name no reader', () => {
    expect(
      filtersNameReader({
        and: [
          { field: 'status', operator: 'equals', value: 'approved' },
          { field: 'notes', operator: 'isEmpty' },
        ],
      })
    ).toBe(false)
    expect(filtersNameReader(undefined)).toBe(false)
  })
})

describe('readerFilterRefusal', () => {
  test('names the field, its type and $currentUser', () => {
    expect(
      readerFilterRefusal({
        name: 'my_count',
        type: 'count',
        filters: { field: 'owner', operator: 'equals', value: '$currentUser.id' },
      })
    ).toMatch(/my_count[\s\S]*a count[\s\S]*\$currentUser/)
  })

  test('is undefined when the filters name no reader', () => {
    expect(readerFilterRefusal({ name: 'my_count', type: 'count' })).toBeUndefined()
  })
})
