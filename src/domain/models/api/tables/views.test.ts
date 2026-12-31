/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  listViewsResponseSchema,
  getViewResponseSchema,
  getViewRecordsResponseSchema,
} from './views'

const validView = {
  id: 'view_1',
  name: 'Default View',
  sorts: [{ field: 'name', direction: 'asc' }],
  fields: ['name', 'status'],
  groupBy: { field: 'status' },
  isDefault: true,
}

describe('listViewsResponseSchema', () => {
  test('accepts valid list response', () => {
    const result = decodeSafe(listViewsResponseSchema)([validView])
    expect(result.success).toBe(true)
  })

  test('accepts empty list', () => {
    const result = decodeSafe(listViewsResponseSchema)([])
    expect(result.success).toBe(true)
  })
})

describe('getViewResponseSchema', () => {
  test('accepts flat view response with required fields', () => {
    const result = decodeSafe(getViewResponseSchema)({
      id: 'view_1',
      name: 'Default View',
    })
    expect(result.success).toBe(true)
  })

  test('accepts view response with all optional fields', () => {
    const result = decodeSafe(getViewResponseSchema)({
      id: 'view_1',
      name: 'Filtered View',
      filters: {
        and: [{ field: 'status', operator: 'equals', value: 'active' }],
      },
      sorts: [{ field: 'name', direction: 'asc' }],
      fields: ['name', 'status'],
      groupBy: { field: 'status' },
      isDefault: true,
    })
    expect(result.success).toBe(true)
  })
})

describe('a view listed under a section', () => {
  test('carries the section it is listed under', () => {
    const decoded = Schema.decodeSync(getViewResponseSchema)({
      id: 'overdue',
      name: 'Overdue',
      section: 'Follow-up',
    })
    expect(decoded.section).toBe('Follow-up')
  })
})

describe('getViewRecordsResponseSchema', () => {
  test('accepts records with pagination', () => {
    const result = decodeSafe(getViewRecordsResponseSchema)({
      records: [],
      pagination: {
        page: 1,
        limit: 20,
        offset: 0,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    })
    expect(result.success).toBe(true)
  })

  test('accepts records without pagination', () => {
    const result = decodeSafe(getViewRecordsResponseSchema)({
      records: [],
    })
    expect(result.success).toBe(true)
  })
})
