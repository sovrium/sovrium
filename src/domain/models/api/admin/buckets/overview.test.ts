/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  bucketsOverviewQuerySchema,
  bucketsOverviewSeriesPointSchema,
  bucketsOverviewByProviderSchema,
  bucketsOverviewTotalsSchema,
  bucketsOverviewSeriesSchema,
  bucketsOverviewResponseSchema,
} from './overview'

const validPoint = {
  timestamp: '2026-05-09T10:00:00.000Z',
  uploads: 3,
  bytes: 4096,
}

const validByProvider = { s3: 4, local: 1, bytea: 0 }

const validTotals = {
  buckets: 5,
  files: 12,
  totalBytes: 65_536,
  by_provider: validByProvider,
}

const validSeries = {
  interval: '1h' as const,
  points: [validPoint, { ...validPoint, timestamp: '2026-05-09T11:00:00.000Z' }],
}

describe('bucketsOverviewQuerySchema', () => {
  test('accepts each documented period preset', () => {
    expect(decodeOrThrow(bucketsOverviewQuerySchema)({ period: '24h' }).period).toBe('24h')
    expect(decodeOrThrow(bucketsOverviewQuerySchema)({ period: '7d' }).period).toBe('7d')
    expect(decodeOrThrow(bucketsOverviewQuerySchema)({ period: '30d' }).period).toBe('30d')
  })

  test('defaults period to "24h" when omitted (inherited from periodPresetSchema)', () => {
    const result = decodeOrThrow(bucketsOverviewQuerySchema)({})
    expect(result.period).toBe('24h')
  })

  test('rejects an unknown period preset', () => {
    expect(() => decodeOrThrow(bucketsOverviewQuerySchema)({ period: '1y' })).toThrow()
  })
})

describe('bucketsOverviewSeriesPointSchema', () => {
  test('accepts a fully-populated point with zeros', () => {
    const result = decodeOrThrow(bucketsOverviewSeriesPointSchema)({
      timestamp: '2026-05-09T10:00:00.000Z',
      uploads: 0,
      bytes: 0,
    })
    expect(result.uploads).toBe(0)
    expect(result.bytes).toBe(0)
  })

  test('rejects a non-ISO timestamp', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewSeriesPointSchema)({ ...validPoint, timestamp: 'yesterday' })
    ).toThrow()
  })

  test('rejects a non-integer uploads count', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewSeriesPointSchema)({ ...validPoint, uploads: 1.5 })
    ).toThrow()
  })

  test('rejects a negative bytes value', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewSeriesPointSchema)({ ...validPoint, bytes: -1 })
    ).toThrow()
  })
})

describe('bucketsOverviewByProviderSchema', () => {
  test('accepts a fixed-shape provider count snapshot', () => {
    const result = decodeOrThrow(bucketsOverviewByProviderSchema)(validByProvider)
    expect(result.s3).toBe(4)
    expect(result.local).toBe(1)
    expect(result.bytea).toBe(0)
  })

  test('rejects when a required provider key is missing', () => {
    expect(() => decodeOrThrow(bucketsOverviewByProviderSchema)({ s3: 4, local: 1 })).toThrow()
  })

  test('rejects negative counts', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewByProviderSchema)({ ...validByProvider, s3: -1 })
    ).toThrow()
  })
})

describe('bucketsOverviewTotalsSchema', () => {
  test('accepts a fully-populated totals block', () => {
    const result = decodeOrThrow(bucketsOverviewTotalsSchema)(validTotals)
    expect(result.buckets).toBe(5)
    expect(result.totalBytes).toBe(65_536)
    expect(result.by_provider.s3).toBe(4)
  })

  test('rejects a non-integer buckets count', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewTotalsSchema)({ ...validTotals, buckets: 1.5 })
    ).toThrow()
  })

  test('rejects a missing by_provider block', () => {
    const partial = { buckets: 5, files: 12, totalBytes: 65_536 }
    expect(() => decodeOrThrow(bucketsOverviewTotalsSchema)(partial)).toThrow()
  })
})

describe('bucketsOverviewSeriesSchema', () => {
  test('accepts a series with valid interval and points', () => {
    const result = decodeOrThrow(bucketsOverviewSeriesSchema)(validSeries)
    expect(result.interval).toBe('1h')
    expect(result.points).toHaveLength(2)
  })

  test('accepts an empty points array (no data in window)', () => {
    const result = decodeOrThrow(bucketsOverviewSeriesSchema)({ interval: '1d', points: [] })
    expect(result.points).toEqual([])
  })

  test('rejects an unknown interval value', () => {
    expect(() =>
      decodeOrThrow(bucketsOverviewSeriesSchema)({ ...validSeries, interval: '5m' })
    ).toThrow()
  })

  test('rejects when a point fails the inner schema', () => {
    const bad = { ...validSeries, points: [{ ...validPoint, uploads: -1 }] }
    expect(() => decodeOrThrow(bucketsOverviewSeriesSchema)(bad)).toThrow()
  })
})

describe('bucketsOverviewResponseSchema', () => {
  test('accepts a fully-populated response', () => {
    const result = decodeOrThrow(bucketsOverviewResponseSchema)({
      totals: validTotals,
      series: validSeries,
    })
    expect(result.totals.buckets).toBe(5)
    expect(result.series.points).toHaveLength(2)
  })

  test('rejects a response missing totals', () => {
    expect(() => decodeOrThrow(bucketsOverviewResponseSchema)({ series: validSeries })).toThrow()
  })

  test('rejects a response missing series', () => {
    expect(() => decodeOrThrow(bucketsOverviewResponseSchema)({ totals: validTotals })).toThrow()
  })
})
