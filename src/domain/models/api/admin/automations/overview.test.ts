/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { automationsOverviewQuerySchema, automationsOverviewResponseSchema } from './overview'

const buckets = [
  { timestamp: '2026-05-08T10:00:00.000Z', runs: 5, routineRuns: 60, failures: 0 },
  { timestamp: '2026-05-08T11:00:00.000Z', runs: 6, routineRuns: 60, failures: 1 },
]

const validResponse = {
  totals: {
    automations: 4,
    runs_24h: 120,
    routine_runs_24h: 1440,
    failures_24h: 3,
    success_rate: 0.975,
  },
  series: { interval: '1h' as const, points: buckets },
  points: buckets,
}

describe('automationsOverviewQuerySchema', () => {
  test('applies the period=24h default when no fields are supplied', () => {
    const result = decodeOrThrow(automationsOverviewQuerySchema)({})
    expect(result.period).toBe('24h')
  })

  test('accepts each documented preset', () => {
    expect(decodeOrThrow(automationsOverviewQuerySchema)({ period: '24h' }).period).toBe('24h')
    expect(decodeOrThrow(automationsOverviewQuerySchema)({ period: '7d' }).period).toBe('7d')
    expect(decodeOrThrow(automationsOverviewQuerySchema)({ period: '30d' }).period).toBe('30d')
  })

  test('rejects an unknown preset', () => {
    expect(() => decodeOrThrow(automationsOverviewQuerySchema)({ period: '90d' })).toThrow()
  })
})

describe('automationsOverviewResponseSchema', () => {
  test('accepts a fully-populated response', () => {
    const result = decodeOrThrow(automationsOverviewResponseSchema)(validResponse)
    expect(result.totals.runs_24h).toBe(120)
    expect(result.series.interval).toBe('1h')
    expect(result.series.points).toHaveLength(2)
    expect(result.points).toEqual(result.series.points)
  })

  test('rejects a response without the top-level points a chart binds', () => {
    const { points: _omitted, ...withoutPoints } = validResponse
    expect(() => decodeOrThrow(automationsOverviewResponseSchema)(withoutPoints)).toThrow()
  })

  test('accepts a response with an empty points array (zero-traffic period)', () => {
    const result = decodeOrThrow(automationsOverviewResponseSchema)({
      ...validResponse,
      series: { interval: '1d' as const, points: [] },
      points: [],
    })
    expect(result.series.points).toEqual([])
  })

  test('accepts a null success_rate, for a period holding no run', () => {
    const result = decodeOrThrow(automationsOverviewResponseSchema)({
      ...validResponse,
      totals: { ...validResponse.totals, success_rate: null },
    })
    expect(result.totals.success_rate).toBeNull()
  })

  test('rejects a success_rate above 1', () => {
    expect(() =>
      decodeOrThrow(automationsOverviewResponseSchema)({
        ...validResponse,
        totals: { ...validResponse.totals, success_rate: 1.5 },
      })
    ).toThrow()
  })

  test('rejects a negative runs counter', () => {
    expect(() =>
      decodeOrThrow(automationsOverviewResponseSchema)({
        ...validResponse,
        totals: { ...validResponse.totals, runs_24h: -1 },
      })
    ).toThrow()
  })

  test('rejects an unknown series interval', () => {
    expect(() =>
      decodeOrThrow(automationsOverviewResponseSchema)({
        ...validResponse,
        series: { interval: '5m', points: [] },
      })
    ).toThrow()
  })

  test('rejects a series point with a non-ISO timestamp', () => {
    expect(() =>
      decodeOrThrow(automationsOverviewResponseSchema)({
        ...validResponse,
        series: {
          interval: '1h' as const,
          points: [{ timestamp: 'recently', runs: 0, routineRuns: 0, failures: 0 }],
        },
      })
    ).toThrow()
  })
})
