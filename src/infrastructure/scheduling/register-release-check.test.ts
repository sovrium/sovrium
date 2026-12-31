/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { hourlyCronExpression } from './hourly-maintenance'
import { registerReleaseCheck } from './register-release-check'

describe('registerReleaseCheck', () => {
  test('hands the first check to the background and ticks every hour at the app’s minute', async () => {
    const armed: string[] = []
    const checks = { made: 0 }
    const app = { name: 'atelier-marceau' }

    await Effect.runPromise(
      registerReleaseCheck(app).pipe(
        Effect.provideService(CronScheduler, {
          schedule: (cron, _callback, options) =>
            Effect.sync(() => {
              armed.push(`${options?.jobId ?? ''} at ${cron}`)
              return options?.jobId ?? ''
            }),
          cancel: () => Effect.void,
          // Held, not run: the registration must not wait on the check.
          runOnce: (_callback, options) => Effect.sync(() => void armed.push(options.jobId)),
          listJobs: Effect.succeed([]),
        }),
        Effect.provideService(EngineReleases, {
          engineVersion: '0.50.0',
          upgradeCommand: 'sovrium update',
          lastFinding: Effect.undefined,
          checkWhenDue: Effect.sync(() => void (checks.made += 1)),
        })
      )
    )

    expect(armed).toEqual([
      'release-check-boot',
      `release-check at ${hourlyCronExpression(app.name)}`,
    ])
    expect(checks.made).toBe(0)
  })
})
