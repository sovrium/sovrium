/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withheldError } from '@/domain/models/app/automations/confidential-run-service'
import { maskPasswords } from './account-passwords'
import { lastOutputAttemptErrors, runResultClientError } from './client-error'
import { heldPasswordsOf } from './step-record'
import type { ToldRun } from './told-run'
import type { RunAccumulator, RunAutomationResult, StepContext } from './types'

/**
 * The error a confidential run answers its synchronous caller with: the
 * withheld note, as its row keeps it, never the error text, which may quote a
 * value the run carried. A run that succeeded answers what it computed.
 */
const withheldErrors = (
  confidential: boolean,
  result: { readonly error?: string; readonly clientError?: string }
): { readonly error?: string; readonly clientError?: string } => ({
  ...(result.error === undefined ? {} : { error: withheldError(confidential, result.error) }),
  ...(result.clientError === undefined
    ? {}
    : { clientError: withheldError(confidential, result.clientError) }),
})

/** The errors of a run that ended: as it is told, when it did not go through. */
const errorsOf = (
  finalState: RunAccumulator,
  told: ToldRun | undefined
): { readonly error?: string; readonly clientError?: string } => {
  const { clientError } = runResultClientError(finalState)
  if (told === undefined) {
    return {
      ...(finalState.runError === undefined ? {} : { error: finalState.runError }),
      ...(clientError === undefined ? {} : { clientError }),
    }
  }
  return {
    ...(told.error === undefined ? {} : { error: told.error }),
    ...(clientError === undefined ? {} : { clientError: String(told.asItsPageShows(clientError)) }),
  }
}

/**
 * Project a {@link RunAccumulator} into the public {@link RunAutomationResult},
 * which every synchronous caller (a webhook, a run started by hand, a call)
 * reads: the error of one that did not go through is the one it is `told` with
 * (`told-run.ts`), a confidential run's the withheld note, and none quotes a
 * password the run carried. Its last output is whole: a run that called this one
 * goes on with it, and an answer a person or an AI client is given at once leaves
 * the `carriedPasswords`, and what a failed run hides (`asItsPageShows`), out of it
 * (`lastOutputAsSeenBy`).
 */
export const buildRunResult = (
  runId: string,
  finalState: RunAccumulator,
  ctx: StepContext,
  told?: ToldRun
): RunAutomationResult => {
  const carriedPasswords = heldPasswordsOf(ctx, finalState.actions)
  return {
    runId,
    // The loop never leaves a scheduler-managed `'queued'`/`'running'` state: narrow it.
    status: finalState.runStatus as Exclude<RunAccumulator['runStatus'], 'queued' | 'running'>,
    actions: finalState.actions,
    ...(finalState.lastOutput !== undefined ? { lastOutput: finalState.lastOutput } : {}),
    ...maskPasswords(
      withheldErrors(ctx.automation.confidential === true, errorsOf(finalState, told)),
      carriedPasswords
    ),
    ...lastOutputAttemptErrors(finalState),
    ...(finalState.responseOverride !== undefined
      ? { responseOverride: finalState.responseOverride }
      : {}),
    ...(finalState.returnData !== undefined ? { returnData: finalState.returnData } : {}),
    ...(finalState.stopped === true ? { stopped: true } : {}),
    calledWriteOnly: ctx.automation.writeOnly?.called.values() ?? [],
    carriedPasswords,
    ...(told === undefined ? {} : { asItsPageShows: told.asItsPageShows }),
  }
}

/** How a run ended, as its rows store it. */
export const storedStateOf = (state: RunAccumulator) => ({
  engineStatus: state.runStatus,
  engineError: state.runError,
  steps: state.steps,
  outputs: state.actions,
})
