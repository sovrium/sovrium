/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KpiDataSourceSchema, KpiSystemSourceSchema } from './data-source'

describe('KpiSystemSourceSchema', () => {
  const decode = Schema.decodeUnknownSync(KpiSystemSourceSchema)

  test('accepts a value-path system source', () => {
    const result = decode({ endpoint: '/api/admin/overview', valuePath: 'records.total' })
    expect(result.endpoint).toBe('/api/admin/overview')
    expect(result.valuePath).toBe('records.total')
  })

  test('accepts a value-template system source', () => {
    const result = decode({
      endpoint: '/api/admin/overview',
      valueTemplate: '{connections.healthy}/{connections.total}',
    })
    expect(result.valueTemplate).toBe('{connections.healthy}/{connections.total}')
  })

  test('accepts static query params', () => {
    const result = decode({
      endpoint: '/api/admin/overview',
      valuePath: 'runs.recent',
      query: { period: '24h' },
    })
    expect(result.query).toEqual({ period: '24h' })
  })

  test('rejects a missing endpoint', () => {
    expect(() => decode({ valuePath: 'records.total' })).toThrow()
  })

  test('rejects an empty endpoint', () => {
    expect(() => decode({ endpoint: '', valuePath: 'records.total' })).toThrow()
  })

  test('accepts a pollIntervalMs, and leaves it absent when omitted', () => {
    const result = decode({
      endpoint: '/api/admin/overview',
      valuePath: 'runs.recent',
      pollIntervalMs: 15_000,
    })
    expect(result.pollIntervalMs).toBe(15_000)
    expect(
      decode({ endpoint: '/api/admin/overview', valuePath: 'runs.recent' }).pollIntervalMs
    ).toBe(undefined)
  })

  test('refuses refreshMode as an unknown key', () => {
    expect(() =>
      decode(
        { endpoint: '/api/admin/overview', valuePath: 'runs.recent', refreshMode: 'poll' },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })

  test('rejects a pollIntervalMs outside 1000..300000 or not a whole number', () => {
    const base = { endpoint: '/api/admin/overview', valuePath: 'runs.recent' }
    expect(() => decode({ ...base, pollIntervalMs: 999 })).toThrow()
    expect(() => decode({ ...base, pollIntervalMs: 300_001 })).toThrow()
    expect(() => decode({ ...base, pollIntervalMs: 1500.5 })).toThrow()
    expect(decode({ ...base, pollIntervalMs: 1000 }).pollIntervalMs).toBe(1000)
    expect(decode({ ...base, pollIntervalMs: 300_000 }).pollIntervalMs).toBe(300_000)
  })
})

describe('KpiDataSourceSchema (discriminated union)', () => {
  const decode = Schema.decodeUnknownSync(KpiDataSourceSchema)

  test('accepts the DB-table binding (table required, unchanged)', () => {
    const result = decode({
      table: 'orders',
      filter: [{ field: 'status', operator: 'eq', value: 'completed' }],
    })
    expect('table' in result && result.table).toBe('orders')
  })

  test('accepts the DB-table binding with additional shared controls (mode)', () => {
    const result = decode({ table: 'apps', mode: 'list' })
    expect('table' in result && result.table).toBe('apps')
  })

  test('accepts the system-source binding (no table)', () => {
    const result = decode({
      system: { endpoint: '/api/admin/overview', valuePath: 'records.total' },
    })
    expect('system' in result && result.system.valuePath).toBe('records.total')
  })

  test('a system source carries no `table` key — app.tables cross-validation is skipped', () => {
    const result = decode({
      system: { endpoint: '/api/admin/overview', valueTemplate: '{a.b}/{a.c}' },
    })
    expect('table' in result).toBe(false)
  })

  test('accepts the storage-quota tile binding for the bucket file browser', () => {
    // A storage-quota bar expressed as config: a KPI bound to the bucket overview
    // endpoint, reading the pre-computed totals.totalBytes scalar via valuePath.
    const result = decode({
      system: { endpoint: '/api/admin/buckets/overview', valuePath: 'totals.totalBytes' },
    })
    expect('system' in result && result.system.endpoint).toBe('/api/admin/buckets/overview')
    expect('system' in result && result.system.valuePath).toBe('totals.totalBytes')
  })
})
