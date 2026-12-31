/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { purgeMemberUsageAlongside } from './activity-log-retention'
import { RetentionSweepFailure } from './read-write-sweep'

/**
 * The member AI usage purge rides the daily activity-log sweep: a refused
 * purge is its own failure, answered rather than thrown, so the sweep still
 * answers how many activity-log rows it deleted.
 */
describe('purgeMemberUsageAlongside', () => {
  test('answers how many usage rows went', async () => {
    expect(await purgeMemberUsageAlongside(async () => 3)).toBe(3)
  })

  test('a refused purge is wrapped in its own RetentionSweepFailure and never thrown', async () => {
    const refusal = new Error('cannot execute DELETE in a read-only transaction')
    const outcome = await purgeMemberUsageAlongside(async () => {
      throw refusal
    })
    expect(outcome).toBeInstanceOf(RetentionSweepFailure)
    expect((outcome as RetentionSweepFailure).table).toBe('system.ai_member_usage')
    expect((outcome as RetentionSweepFailure).cause).toBe(refusal)
  })

  test('a refused agent day purge names its own table', async () => {
    const outcome = await purgeMemberUsageAlongside(
      async () => {
        throw new Error('cannot execute DELETE in a read-only transaction')
      },
      { table: 'system.ai_agent_daily_usage', rows: 'agent daily AI usage' }
    )
    expect((outcome as RetentionSweepFailure).table).toBe('system.ai_agent_daily_usage')
  })
})
