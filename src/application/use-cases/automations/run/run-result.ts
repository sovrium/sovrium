/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withheldError } from '@/domain/models/app/automations/confidential-run-service'
import { lastOutputAttemptErrors, runResultClientError } from './client-error'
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

/**
 * Project a {@link RunAccumulator} into the public {@link RunAutomationResult},
 * which every synchronous caller (a webhook, a run started by hand, a call)
 * reads: a confidential run's error reaches it as the withheld note.
 */
export const buildRunResult = (
  runId: string,
  finalState: RunAccumulator,
  ctx: StepContext
): RunAutomationResult => ({
  runId,
  // The loop never leaves a scheduler-managed `'queued'`/`'running'` state: narrow it.
  status: finalState.runStatus as Exclude<RunAccumulator['runStatus'], 'queued' | 'running'>,
  actions: finalState.actions,
  ...(finalState.lastOutput !== undefined ? { lastOutput: finalState.lastOutput } : {}),
  ...withheldErrors(ctx.automation.confidential === true, {
    ...(finalState.runError !== undefined ? { error: finalState.runError } : {}),
    ...runResultClientError(finalState),
  }),
  ...lastOutputAttemptErrors(finalState),
  ...(finalState.responseOverride !== undefined
    ? { responseOverride: finalState.responseOverride }
    : {}),
  ...(finalState.returnData !== undefined ? { returnData: finalState.returnData } : {}),
  ...(finalState.stopped === true ? { stopped: true } : {}),
  calledWriteOnly: ctx.automation.writeOnly?.called.values() ?? [],
})
