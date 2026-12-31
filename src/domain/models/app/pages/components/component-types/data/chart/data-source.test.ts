/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ChartDataSourceSchema, ChartSystemSourceSchema } from './data-source'

describe('ChartSystemSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(ChartSystemSourceSchema)

  test('accepts an endpoint + rowsKey + static query system source', () => {
    const result = decode({
      endpoint: '/api/analytics/overview',
      rowsKey: 'timeSeries',
      query: { granularity: 'day' },
    })
    expect(result.endpoint).toBe('/api/analytics/overview')
    expect(result.rowsKey).toBe('timeSeries')
    expect(result.query).toEqual({ granularity: 'day' })
  })

  test('accepts an endpoint-only system source (rowsKey/query optional)', () => {
    const result = decode({ endpoint: '/api/admin/overview' })
    expect(result.endpoint).toBe('/api/admin/overview')
  })

  test('rejects a missing endpoint', () => {
    expect(() => decode({ rowsKey: 'items' })).toThrow()
  })

  test('rejects an empty endpoint', () => {
    expect(() => decode({ endpoint: '', rowsKey: 'items' })).toThrow()
  })
})

describe('ChartDataSourceSchema (discriminated union)', () => {
  const decode = Schema.decodeUnknownSync(ChartDataSourceSchema)

  test('accepts the unchanged DB-table binding (table form)', () => {
    const result = decode({ table: 'orders' })
    expect('table' in result && result.table).toBe('orders')
  })

  test('accepts the DB-table binding with shared controls (view/filter/sort)', () => {
    const result = decode({
      table: 'orders',
      filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
    })
    expect('table' in result && result.table).toBe('orders')
  })

  test('accepts the system-source binding (no table)', () => {
    const result = decode({
      system: { endpoint: '/api/analytics/overview', rowsKey: 'timeSeries' },
    })
    expect('system' in result && result.system.rowsKey).toBe('timeSeries')
  })

  test('a system source carries no `table` key — app.tables cross-validation is skipped', () => {
    const result = decode({
      system: { endpoint: '/api/analytics/overview' },
    })
    expect('table' in result).toBe(false)
  })
})
