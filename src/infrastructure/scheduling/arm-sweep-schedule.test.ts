/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Data, Effect } from 'effect'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { CronScheduler } from '@/application/ports/services/cron-scheduler'

class ArmRefused extends Data.TaggedError('ArmRefused')<{ readonly reason: string }> {}

type Armed = { readonly cron: string; readonly jobId?: string; readonly timezone?: string }

/** A scheduler that records what it was asked to arm, or refuses every schedule. */
const schedulerThat = (refuse: boolean, armed: Armed[]): CronScheduler['Service'] =>
  ({
    schedule: (
      cron: string,
      _callback: unknown,
      options?: { jobId?: string; timezone?: string }
    ) =>
      refuse
        ? Effect.fail(new ArmRefused({ reason: 'bad cron' }))
        : Effect.sync(() => {
            armed.push({ cron, jobId: options?.jobId, timezone: options?.timezone })
            return options?.jobId ?? 'job'
          }),
  }) as unknown as CronScheduler['Service']

const schedule = {
  cronExpression: '30 3 * * *',
  jobId: 'auth-expired-rows',
  armFailure: '[test] failed to arm',
  sweep: Effect.void,
}

describe('armSweepSchedule', () => {
  test('arms the cron expression under its job id and answers the job id', async () => {
    const armed: Armed[] = []
    const id = await Effect.runPromise(armSweepSchedule(schedulerThat(false, armed), schedule))
    expect(id).toBe('auth-expired-rows')
    expect(armed).toHaveLength(1)
    expect(armed[0]).toMatchObject({ cron: '30 3 * * *', jobId: 'auth-expired-rows' })
    expect(typeof armed[0]?.timezone).toBe('string')
  })

  test('a schedule that cannot be armed answers undefined instead of failing', async () => {
    const id = await Effect.runPromise(armSweepSchedule(schedulerThat(true, []), schedule))
    expect(id).toBeUndefined()
  })
})
