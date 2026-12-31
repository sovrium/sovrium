/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { formAnalyticsQuerySchema, formAnalyticsResponseSchema } from './analytics'

/** The aggregate a single-page form answers after three submissions over two days. */
const singlePageAggregate = {
  totalCount: 3,
  completionRate: 2 / 3,
  dropOffByStep: null,
  submissionsPerDay: [
    { day: '2026-10-05', count: 1 },
    { day: '2026-10-06', count: 2 },
  ],
  averageCompletionTime: 0,
  attachmentCount: 0,
}

describe('formAnalyticsResponseSchema', () => {
  test('accepts the aggregate of a single-page form (null drop-off)', () => {
    expect(decodeOrThrow(formAnalyticsResponseSchema)(singlePageAggregate)).toEqual(
      singlePageAggregate
    )
  })

  test('accepts the aggregate of a multi-step form (one zero row per step)', () => {
    const body = {
      ...singlePageAggregate,
      dropOffByStep: [
        { stepName: 'contact', droppedCount: 0 },
        { stepName: 'details', droppedCount: 0 },
      ],
    }
    expect(decodeOrThrow(formAnalyticsResponseSchema)(body)).toEqual(body)
  })

  test('accepts the empty window: zero count, zero rate, no day', () => {
    const body = { ...singlePageAggregate, totalCount: 0, completionRate: 0, submissionsPerDay: [] }
    expect(decodeOrThrow(formAnalyticsResponseSchema)(body)).toEqual(body)
  })

  test('accepts a quiet day of the window, counted zero', () => {
    const body = {
      ...singlePageAggregate,
      submissionsPerDay: [
        { day: '2026-10-05', count: 0 },
        { day: '2026-10-06', count: 2 },
      ],
    }
    expect(decodeOrThrow(formAnalyticsResponseSchema)(body)).toEqual(body)
  })

  test('accepts the opted-out body', () => {
    const body = { disabled: true, reason: 'analytics-opted-out' } as const
    expect(decodeOrThrow(formAnalyticsResponseSchema)(body)).toEqual(body)
  })

  test('rejects an opted-out body carrying aggregate keys (strict)', () => {
    expect(
      decodeSafe(formAnalyticsResponseSchema)({
        disabled: true,
        reason: 'analytics-opted-out',
        totalCount: 3,
      }).success
    ).toBe(false)
  })

  test('rejects a completion rate above 1', () => {
    expect(
      decodeSafe(formAnalyticsResponseSchema)({ ...singlePageAggregate, completionRate: 1.5 })
        .success
    ).toBe(false)
  })

  test('rejects a day bucket that is not YYYY-MM-DD', () => {
    expect(
      decodeSafe(formAnalyticsResponseSchema)({
        ...singlePageAggregate,
        submissionsPerDay: [{ day: '2026-10-06T00:00:00Z', count: 1 }],
      }).success
    ).toBe(false)
  })
})

describe('formAnalyticsQuerySchema', () => {
  test('accepts the three recognised windows and the omitted one', () => {
    for (const window of ['24h', '7d', '30d']) {
      expect(decodeOrThrow(formAnalyticsQuerySchema)({ window })).toEqual({ window })
    }
    expect(decodeOrThrow(formAnalyticsQuerySchema)({})).toEqual({})
  })

  test('accepts an unrecognised window, which the route falls back to 30d for', () => {
    expect(decodeOrThrow(formAnalyticsQuerySchema)({ window: '90d' })).toEqual({ window: '90d' })
  })
})
