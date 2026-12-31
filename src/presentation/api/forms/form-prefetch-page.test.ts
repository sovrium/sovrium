/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { submissionDayOf } from './form-prefetch-page'

/** 22:30 UTC on the 24th: already the 25th in Auckland. */
const SUBMITTED = new Date('2026-09-24T22:30:00.000Z')

describe('submissionDayOf', () => {
  test('is the calendar day of the instance zone, not the UTC one', () => {
    expect(submissionDayOf(SUBMITTED, 'Pacific/Auckland')).toBe('2026-09-25')
    expect(submissionDayOf(SUBMITTED, 'America/Los_Angeles')).toBe('2026-09-24')
  })

  test('a UTC instance keeps the UTC day', () => {
    expect(submissionDayOf(SUBMITTED, 'UTC')).toBe('2026-09-24')
  })
})
