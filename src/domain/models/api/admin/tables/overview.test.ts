/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  tablesOverviewQuerySchema,
  tableOverviewBreakdownItemSchema,
  tablesOverviewResponseSchema,
} from './overview'

const validBreakdownItem = {
  name: 'contacts',
  label: 'Contacts',
  rowCount: 124,
  softDeletedCount: 3,
  lastWriteAt: '2026-05-09T10:00:00.000Z',
  writesInPeriod: 7,
}

const validResponse = {
  totals: {
    tables: 1,
    total_rows: 124,
    soft_deleted_rows: 3,
    writes_in_period: 7,
  },
  by_table: [validBreakdownItem],
  series: {
    interval: '1h' as const,
    points: [
      { timestamp: '2026-05-09T10:00:00.000Z', writes: 4 },
      { timestamp: '2026-05-09T11:00:00.000Z', writes: 3 },
    ],
  },
}

describe('tablesOverviewQuerySchema', () => {
  test('defaults period to "24h" when omitted', () => {
    const result = decodeOrThrow(tablesOverviewQuerySchema)({})
    expect(result.period).toBe('24h')
  })

  test('accepts each documented preset', () => {
    expect(decodeOrThrow(tablesOverviewQuerySchema)({ period: '7d' }).period).toBe('7d')
    expect(decodeOrThrow(tablesOverviewQuerySchema)({ period: '30d' }).period).toBe('30d')
  })

  test('rejects an unknown preset', () => {
    expect(() => decodeOrThrow(tablesOverviewQuerySchema)({ period: '90d' })).toThrow()
  })
})

describe('tableOverviewBreakdownItemSchema', () => {
  test('accepts a fully-populated breakdown row', () => {
    const result = decodeOrThrow(tableOverviewBreakdownItemSchema)(validBreakdownItem)
    expect(result.name).toBe('contacts')
    expect(result.rowCount).toBe(124)
    expect(result.lastWriteAt).toBe('2026-05-09T10:00:00.000Z')
  })

  test('accepts a dormant table with null lastWriteAt', () => {
    const result = decodeOrThrow(tableOverviewBreakdownItemSchema)({
      ...validBreakdownItem,
      lastWriteAt: null,
      writesInPeriod: 0,
    })
    expect(result.lastWriteAt).toBeNull()
    expect(result.writesInPeriod).toBe(0)
  })

  test('rejects an empty name', () => {
    expect(() =>
      decodeOrThrow(tableOverviewBreakdownItemSchema)({ ...validBreakdownItem, name: '' })
    ).toThrow()
  })

  test('rejects an empty label', () => {
    expect(() =>
      decodeOrThrow(tableOverviewBreakdownItemSchema)({ ...validBreakdownItem, label: '' })
    ).toThrow()
  })

  test('rejects a negative rowCount', () => {
    expect(() =>
      decodeOrThrow(tableOverviewBreakdownItemSchema)({ ...validBreakdownItem, rowCount: -1 })
    ).toThrow()
  })

  test('rejects a non-ISO lastWriteAt', () => {
    expect(() =>
      decodeOrThrow(tableOverviewBreakdownItemSchema)({
        ...validBreakdownItem,
        lastWriteAt: 'recently',
      })
    ).toThrow()
  })
})

describe('tablesOverviewResponseSchema', () => {
  test('accepts a fully-populated response', () => {
    const result = decodeOrThrow(tablesOverviewResponseSchema)(validResponse)
    expect(result.totals.tables).toBe(1)
    expect(result.by_table).toHaveLength(1)
    expect(result.series.interval).toBe('1h')
    expect(result.series.points).toHaveLength(2)
  })

  test('accepts a response with no tables (empty by_table and totals.tables=0)', () => {
    const empty = {
      totals: { tables: 0, total_rows: 0, soft_deleted_rows: 0, writes_in_period: 0 },
      by_table: [],
      series: { interval: '1d' as const, points: [] },
    }
    const result = decodeOrThrow(tablesOverviewResponseSchema)(empty)
    expect(result.by_table).toEqual([])
    expect(result.series.points).toEqual([])
  })

  test('rejects a totals block missing a required key', () => {
    const broken = {
      ...validResponse,
      totals: {
        tables: 1,
        total_rows: 124,
        soft_deleted_rows: 3,
      },
    }
    expect(() => decodeOrThrow(tablesOverviewResponseSchema)(broken)).toThrow()
  })

  test('rejects a series with an unknown interval', () => {
    const broken = {
      ...validResponse,
      series: { ...validResponse.series, interval: '5m' },
    }
    expect(() => decodeOrThrow(tablesOverviewResponseSchema)(broken)).toThrow()
  })

  test('rejects a series point with negative writes', () => {
    const broken = {
      ...validResponse,
      series: {
        ...validResponse.series,
        points: [{ timestamp: '2026-05-09T10:00:00.000Z', writes: -1 }],
      },
    }
    expect(() => decodeOrThrow(tablesOverviewResponseSchema)(broken)).toThrow()
  })
})

describe('tableOverviewBreakdownItemSchema description', () => {
  test('carries what the table says it holds, and leaves it optional', () => {
    expect(
      decodeOrThrow(tableOverviewBreakdownItemSchema)({
        ...validBreakdownItem,
        description: 'Everyone we have spoken to.',
      }).description
    ).toBe('Everyone we have spoken to.')
    expect(
      decodeOrThrow(tableOverviewBreakdownItemSchema)(validBreakdownItem).description
    ).toBeUndefined()
  })
})
