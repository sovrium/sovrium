/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What is told of a run at the moment it ends or pauses: to whoever started or replayed
 * it, and, when it did not go through, to the operator it is emailed to, to the automation
 * that handles the failure, to the one that called it, to the server log.
 *
 * It is what the run's own page shows. The run is told once ({@link toldRunOf}), from
 * its row and through the function its page reads it with (`run-password-view.ts`), and
 * every road is handed the result: none of them masks an error itself.
 *
 *  - A run that hides nothing is told whole, and nothing is read again.
 *  - Any other costs one read of its row. When it cannot be read, or its end is not on
 *    it, nothing says what the error may show: it is told `***`.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  hasRunEnded,
  hasRunSucceeded,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { withTextsHidden } from '@/domain/models/app/automations/unsaid-starting-data-service'
import { logError } from '@/infrastructure/logging/logger'
import { judgeOf, runMaskOf } from '../run-password-view'
import { errorOverlay } from './confidential-run-storage'
import { maskOfEndingRun, stepsHeldBy } from './ending-run'
import { SECRET_MASK } from './secret-props'
import { hidesNothing, maskShown, type RunMask } from './unsaid-run'
import type { FinaliseRunInput } from './run-persistence'
import type { RunJudge } from '@/application/ports/services/run-history-judge'

/** A run, as whoever is told of it reads it. */
export interface ToldRun {
  /** Why it ended, when it says. */
  readonly error?: string
  /** Anything else of the run that leaves with it: what its steps answered. */
  readonly asItsPageShows: (value: unknown) => unknown
}

/** What is told of a failure that says nothing of itself. */
export const UNEXPLAINED_FAILURE = 'Automation failed'

/** Told of a run nothing can be read of. */
const UNREADABLE: ToldRun = { error: SECRET_MASK, asItsPageShows: withTextsHidden }

/** The run told from its row, as its page reads it; `mask` is what it hides, held in memory. */
const toldFromItsRow = (
  judge: RunJudge,
  ended: FinaliseRunInput,
  mask: RunMask
): Effect.Effect<ToldRun, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const row = yield* repo.findById(ended.runId).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          logError('[automation] a run could not be read to tell how it ended', cause)
        })
      ),
      // effect-swallow: logged above; its error is told as `***` rather than unmasked.
      Effect.orElseSucceed(() => undefined)
    )
    if (row === undefined || !hasRunEnded(row.status) || row.error === null) return UNREADABLE
    // Only the row of a run an earlier version started is judged by its steps too.
    const steps = row.follows === undefined && row.triggerData !== null ? stepsHeldBy(ended) : []
    return {
      error: maskShown(row.error, yield* runMaskOf(judge, row, steps)),
      asItsPageShows: (value) => maskShown(value, mask),
    }
  })

/** Whether the run ended without going through: a filter that stopped it says no error. */
const didNotGoThrough = ({ engineStatus, engineError }: FinaliseRunInput): boolean =>
  hasRunEnded(engineStatus) &&
  !hasRunSucceeded(engineStatus) &&
  (engineStatus !== 'skipped' || engineError !== undefined)

/**
 * How the run that `ended`, or paused, is told; `undefined` for one that went through or
 * waits and hides nothing: it is answered what it computed. Read once it is on its row.
 */
export const toldRunOf = Effect.fn('automations.told-run-of')(function* (ended: FinaliseRunInput) {
  const { source, engineError } = ended
  if (source === undefined) return undefined
  const judge = yield* judgeOf(source.app)
  const mask = yield* maskOfEndingRun(judge, ended)
  const { error } = errorOverlay(ended)
  const failed = didNotGoThrough(ended)
  if (!failed && hidesNothing(mask)) return undefined
  // Nothing to look for in its error: the run hides nothing, says nothing, went through, or
  // is a confidential one, which ends on a fixed sentence.
  if (!failed || hidesNothing(mask) || error === undefined || error !== engineError) {
    const told: ToldRun = {
      ...(error === undefined ? {} : { error }),
      asItsPageShows: (value) => maskShown(value, mask),
    }
    return told
  }
  return yield* toldFromItsRow(judge, ended, mask)
})
