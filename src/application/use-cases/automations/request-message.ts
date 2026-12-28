/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an approval request asks, as its readers are shown it: a text of the run that raised
 * it, which hides what that run's page does (`run-password-view.ts`), before and after the
 * decision. It is judged as it is read, and the row is never rewritten.
 *
 * Every reader goes through here: the list of requests, those of a table and of a record,
 * the raw tables, the page an email opens ({@link requestsAsTheirRunsRead}), the first
 * email ({@link emailedAtRaise}) and the reminder ({@link emailedMessageOf}).
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { coerceTimestampToMs } from '@/domain/kernel/time/time-series-bucketing'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import { hasRunEnded } from '@/domain/models/app/automations/trigger/trigger-history-service'
import { logError } from '@/infrastructure/logging/logger'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { heldPasswords, maskPasswords } from './run/account-passwords'
import { SECRET_MASK } from './run/secret-props'
import { judgedByRow, type RunInHand } from './run/started-run'
import { maskShown, mayHoldPassword, type RunMask } from './run/unsaid-run'
import { judgedRuns, judgeOf, runMaskOf, type StoredTime } from './run-password-view'
import type { ActionRunContext } from './action-handlers/shared'
import type { RunJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

/** The words a request nothing of which is shown is emailed with: nothing of the run. */
const WITHHELD_MESSAGE = 'An approval request is waiting for your answer.'

/** A request, as far as its message is judged. */
export interface AskedByRun {
  readonly runId: string | null
  readonly message?: string | null
  /** When its run started, for a reader that holds it: it settles most requests without a read. */
  readonly runStartedAt?: StoredTime
  readonly createdAt?: StoredTime
}

const msOf = (time: StoredTime): number | undefined => {
  if (time === null || time === undefined) return undefined
  const at = coerceTimestampToMs(time)
  return Number.isNaN(at) ? undefined : at
}

/**
 * Whether a run ended without saying which value was a password: it keeps `***` where it
 * learnt one, so what it asked before is looked for on its row.
 */
const endedUnsaid = (status: string | undefined, follows: boolean | undefined): boolean =>
  follows !== true && hasRunEnded(status ?? '')

/**
 * `message` as the page of `run` reads: for a run that {@link endedUnsaid}, what its own row
 * hides of the same sentence is hidden, and a sentence it does not say is hidden whole.
 */
const messageOf = (
  judge: RunJudge,
  { run, mask }: { readonly run: RunInHand; readonly mask: RunMask },
  message: string
): string => {
  const compared = endedUnsaid(run.status, run.word.follows) && mayHoldPassword(judge, run)
  if (mask.keeps !== undefined || !compared) return maskShown(message, mask)
  const { hidden, unjudged } = judgedByRow([message], run, mask)
  return unjudged.length > 0
    ? SECRET_MASK
    : maskShown(maskPasswords(message, heldPasswords(hidden)), mask)
}

/**
 * `requests`, each message as the page of its run reads. The runs are read in one statement,
 * and none is in an app where no run may have held a password. A request whose run cannot be
 * read hides its message, unless no automation could have held one.
 */
export const requestsAsTheirRunsRead = Effect.fn('automations.requests-as-their-runs-read')(
  function* <R extends AskedByRun>(app: App, requests: readonly R[]) {
    const judge = yield* judgeOf(app)
    const judged = requests.filter(
      ({ runId, message, runStartedAt }) =>
        runId !== null && typeof message === 'string' && judge.mayHaveOpened(msOf(runStartedAt))
    )
    if (judged.length === 0) return requests
    const ids = [...new Set(judged.flatMap(({ runId }) => runId ?? []))]
    const rows = yield* AutomationRunRepository.use((repo) => repo.findRunsByIds(ids)).pipe(
      Effect.tapError((cause) =>
        Effect.sync(() => {
          logError('[automations] the runs of approval requests could not be read', cause)
        })
      ),
      // effect-swallow: logged above; a request whose run could not be read hides its message.
      Effect.orElseSucceed(() => [])
    )
    const read = yield* judgedRuns(
      judge,
      rows.map((run) => ({ run, compared: endedUnsaid(run.status, run.follows) }))
    )
    const runs = new Map(rows.map(({ id }, at) => [id, read[at]!] as const))
    const asked = new Set(judged)
    return requests.map((request) => {
      const { runId, message, createdAt } = request
      if (!asked.has(request) || typeof message !== 'string') return request
      const run = runs.get(runId ?? '')
      if (run !== undefined) return { ...request, message: messageOf(judge, run, message) }
      return judge.mayHaveOpened(msOf(createdAt)) ? { ...request, message: SECRET_MASK } : request
    })
  }
)

/** `message`, once judged, as an email says it: the engine's own sentence when none of it is shown. */
export const emailedMessageOf = (message: string | null | undefined): string =>
  message === null || message === undefined || message === SECRET_MASK ? WITHHELD_MESSAGE : message

/**
 * What the first email of a request says: its message as the page of the run will read once
 * it waits. The run holds more than its row does: it is judged by what the row will keep of
 * the data that started it, and by what its steps answered so far.
 */
export const emailedAtRaise = Effect.fn('automations.emailed-at-raise')(function* (
  app: App,
  asked: {
    readonly runId: string | undefined
    readonly message: string
    readonly runContext: Pick<ActionRunContext, 'triggerData' | 'previousSteps'> | undefined
  }
) {
  const { runId, message, runContext } = asked
  const judge = yield* judgeOf(app)
  if (!judge.mayHaveOpened(onDevTimeline().getTime())) return message
  const row =
    runId === undefined
      ? undefined
      : yield* AutomationRunRepository.use((repo) => repo.findById(runId)).pipe(
          Effect.tapError((cause) =>
            Effect.sync(() => {
              logError('[automations] the run of an approval request could not be read', cause)
            })
          ),
          // effect-swallow: logged above; the email then says nothing of the run.
          Effect.orElseSucceed(() => undefined)
        )
  if (row === undefined || runContext === undefined) return WITHHELD_MESSAGE
  const run = { ...row, triggerData: boundStoredTriggerBody(runContext.triggerData) }
  const steps = Object.entries(runContext.previousSteps).map(([name, output]) => ({ name, output }))
  return emailedMessageOf(maskShown(message, yield* runMaskOf(judge, run, steps)))
})
