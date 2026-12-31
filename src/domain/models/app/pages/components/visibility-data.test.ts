/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { VisibilitySchema } from './visibility'
import { DataVisibilitySchema } from './visibility-data'

describe('DataVisibilitySchema', () => {
  test('should accept a table and a filter, leaving exists to its default', () => {
    const result = Schema.decodeSync(DataVisibilitySchema)({
      table: 'settings',
      filter: [{ field: 'seats_left', operator: 'gt', value: 0 }],
    })
    expect(result.table).toBe('settings')
    expect(result.filter?.[0]?.operator).toBe('gt')
    expect(result.exists).toBeUndefined()
  })

  test('should accept exists: false and a table with no filter', () => {
    const result = Schema.decodeSync(DataVisibilitySchema)({
      table: 'profiles',
      exists: false,
    })
    expect(result.exists).toBe(false)
    expect(result.filter).toBeUndefined()
  })

  test('should accept the reader, the URL and a relative date as filter values', () => {
    const result = Schema.decodeSync(DataVisibilitySchema)({
      table: 'lives',
      filter: [
        { field: 'owner', operator: 'eq', value: '$currentUser.id' },
        { field: 'room', operator: 'eq', value: { kind: 'routeParam', name: 'room' } },
        { field: 'starts_on', operator: 'gte', value: '$today-7d' },
      ],
    })
    expect(result.filter).toHaveLength(3)
  })

  test('should refuse an empty table name and an empty filter', () => {
    expect(() => Schema.decodeSync(DataVisibilitySchema)({ table: '' })).toThrow()
    expect(() =>
      Schema.decodeSync(DataVisibilitySchema)({ table: 'settings', filter: [] })
    ).toThrow()
  })

  test('should refuse an exists that is not a boolean', () => {
    expect(() =>
      Schema.decodeUnknownSync(DataVisibilitySchema)({ table: 'settings', exists: 'no' })
    ).toThrow()
  })

  test('should be reachable as visibility.data, beside the other gates', () => {
    const result = Schema.decodeSync(VisibilitySchema)({
      when: 'authenticated',
      data: { table: 'settings', filter: [{ field: 'seats_left', operator: 'lte', value: 0 }] },
    })
    expect(result.data?.table).toBe('settings')
    expect(result.when).toBe('authenticated')
  })
})
