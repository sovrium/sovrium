/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect } from 'effect'
import { TestClock } from 'effect/testing'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { EmailSender } from '@/application/ports/services/email-sender'
import { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { sendFailureRollup } from './send-failure-rollup'
import type { App } from '@/domain/models/app'

const HOUR = 60 * 60 * 1000

/** Run `program` with a history that records the window each roll-up reads, and holds nothing back. */
const recordingWindows = () => {
  const windows: Array<{ readonly from: number; readonly to: number }> = []
  const provide = <A, E>(
    program: Effect.Effect<A, E, Effect.Services<ReturnType<typeof sendFailureRollup>>>
  ) =>
    program.pipe(
      Effect.provideService(AutomationRunOutcomeRepository, {
        listFinalFailures: (input: { readonly from: Date; readonly to: Date }) =>
          Effect.sync(() => {
            windows.push({ from: input.from.getTime(), to: input.to.getTime() })
            return []
          }),
      } as unknown as AutomationRunOutcomeRepository['Service']),
      Effect.provideService(FailureAlertHoldBack, {
        take: Effect.succeed({ groups: [], overflow: undefined }),
      } as unknown as FailureAlertHoldBack['Service']),
      // Nothing to report: none of these is reached.
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(RunHistoryJudge, {} as RunHistoryJudge['Service']),
      Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
      Effect.provideService(EmailSender, {} as EmailSender['Service'])
    )
  return { windows, provide }
}

describe('sendFailureRollup', () => {
  test('one Effect, built once and run at two instants, reports two different hours', async () => {
    const { windows, provide } = recordingWindows()
    const rollup = provide(sendFailureRollup({ name: 'shop' } as App))

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.adjust(Duration.hours(5))
        yield* rollup
        yield* TestClock.adjust(Duration.hours(1))
        yield* rollup
      }).pipe(Effect.provide(TestClock.layer()))
    )

    expect(windows.map((window) => window.to)).toEqual([5 * HOUR, 6 * HOUR])
    // Each reads the hour it reports and the hour before it.
    expect(windows.map((window) => window.from)).toEqual([3 * HOUR, 4 * HOUR])
  })

  test('an explicit instant is the end of the hour it reports', async () => {
    const { windows, provide } = recordingWindows()

    await Effect.runPromise(
      provide(sendFailureRollup({ name: 'shop' } as App, new Date(10 * HOUR)))
    )

    expect(windows).toEqual([{ from: 8 * HOUR, to: 10 * HOUR }])
  })
})
