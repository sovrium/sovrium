/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator alert of a run that never started because its row could not be
 * written to the run history (a full disk, a read-only database).
 *
 * Raised where admission refuses the start, so every road a caller follows a
 * run on inherits it, and a road that later refuses an unrecorded start too
 * inherits it without a change here. The refused start counts as a failure of
 * its automation for the operators only: it goes through the same alert as a
 * final failure (recipients, preferences, the hourly hold-back the roll-up
 * sums; `notify.afterConsecutiveFailures` as for any failure the history did
 * not record: no streak can be counted, so it alerts as without a threshold),
 * but fires no `automation-failure` handler (a handler is a run, refused for
 * the same reason) and never counts toward the automatic pause, which reads the
 * history that cannot be written.
 *
 * Sent in a tracked background fiber: the caller is answered its start failure
 * at once, and a slow or broken mail path never delays nor fails that answer.
 */

import { Effect } from 'effect'
import { unrecordedRunError } from '@/domain/models/app/automations/unrecorded-run-service'
import { logError } from '@/infrastructure/logging/logger'
import { notifyPlatformFailure } from '../notify-platform-failure'
import { startInTrackedBackground } from '../tracked-background'
import type { RunRequirements } from './step-requirements'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import type { App } from '@/domain/models/app'

interface UnrecordedStart {
  readonly app: App
  readonly automationName: string
  readonly runId: string
  readonly refusal: unknown
}

/**
 * The alert alone, and nothing else a failed run sets off. Its requirements
 * are the operator alert's and no more: a failure handler (a run) or the
 * automatic pause (the pause store) joining it would widen them, and the
 * declared type refuses that.
 */
const noticeUnrecordedStart = (
  input: UnrecordedStart
): Effect.Effect<
  void,
  never,
  AuthRepository | AutomationRunOutcomeRepository | EmailSender | FailureAlertHoldBack
> =>
  notifyPlatformFailure({
    app: input.app,
    automationName: input.automationName,
    runId: input.runId,
    error: unrecordedRunError(input.refusal),
    failedAt: new Date().toISOString(),
    kind: 'not-recorded',
  }).pipe(
    Effect.catchCause((cause) =>
      // effect-swallow: the start was already refused and its caller answered;
      // a broken alert must not turn into a second failure, only a log line.
      Effect.sync(() =>
        logError('[automation] the alert of a run that could not be recorded failed', cause)
      )
    )
  )

/**
 * Alert the operators that a run of `automationName` did not start. `runId` is
 * the id it would have had: never stored nor printed, it keeps this start apart
 * from every other in the server's own count of the hold-back.
 */
export const alertUnrecordedStart = (
  input: UnrecordedStart
): Effect.Effect<void, never, RunRequirements> =>
  startInTrackedBackground('mail', noticeUnrecordedStart(input)).pipe(
    Effect.withSpan('automations.alert-unrecorded-start')
  )
