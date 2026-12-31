/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { activityLogRetentionCutoff } from './activity-log-retention'

describe('activityLogRetentionCutoff', () => {
  test('is midnight of the same calendar day one year earlier, in the given zone', () => {
    expect(
      activityLogRetentionCutoff(new Date('2026-08-26T13:45:30.123Z'), 'UTC').toISOString()
    ).toBe('2025-08-26T00:00:00.000Z')
  })

  test('reads the calendar day in the zone, not in the process zone', () => {
    // 23:30 UTC on 26 August is already 27 August in Paris (UTC+2 in summer),
    // whose midnight a year earlier is 22:00 UTC on 26 August 2025.
    expect(
      activityLogRetentionCutoff(new Date('2026-08-26T23:30:00Z'), 'Europe/Paris').toISOString()
    ).toBe('2025-08-26T22:00:00.000Z')
  })

  test('handles a leap day by clamping to 28 February, not throwing', () => {
    const cutoff = activityLogRetentionCutoff(new Date('2024-02-29T12:00:00Z'), 'UTC')
    expect(Number.isNaN(cutoff.getTime())).toBe(false)
    expect(cutoff.toISOString()).toBe('2023-02-28T00:00:00.000Z')
  })
})
