/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sumSubmissionCounts } from './overview-projections'
import type { AdminFormAggregateRow } from '@/application/ports/repositories/forms/admin-forms-repository'

/** Build one aggregate row carrying an arbitrary (possibly unusable) count. */
const aggregate = (submissionCount: unknown): AdminFormAggregateRow =>
  ({
    submissionCount,
    // The port models "no submissions yet" as SQL NULL.
    lastSubmissionAt: null,
  }) as unknown as AdminFormAggregateRow

describe('sumSubmissionCounts', () => {
  test('When there are no forms Then the total is 0', () => {
    expect(sumSubmissionCounts([])).toBe(0)
  })

  test('When every aggregate is healthy Then the counts are summed', () => {
    expect(sumSubmissionCounts([aggregate(3), aggregate(4)])).toBe(7)
  })

  test('When Postgres returns bigint counts as strings Then they are parsed', () => {
    expect(sumSubmissionCounts([aggregate('3'), aggregate('4')])).toBe(7)
  })

  test('When one aggregate yields NaN Then the total stays finite', () => {
    // Drizzle's `count()` carries `.mapWith(Number)`, so a count that fails to
    // arrive is already `NaN` — and `NaN ?? 0` is `NaN`. A `NaN` total would fail
    // `adminOverviewResponseSchema` and the whole dashboard with it.
    const total = sumSubmissionCounts([aggregate(5), aggregate(Number.NaN), aggregate(2)])

    expect(Number.isFinite(total)).toBe(true)
    expect(total).toBe(7)
  })

  test('When one aggregate is missing its count Then it contributes 0', () => {
    expect(sumSubmissionCounts([aggregate(5), aggregate(undefined)])).toBe(5)
  })

  test('When every aggregate is unusable Then the total is 0, never NaN', () => {
    const total = sumSubmissionCounts([aggregate(Number.NaN), aggregate(Number.NaN)])

    expect(total).toBe(0)
    expect(Number.isFinite(total)).toBe(true)
  })
})
