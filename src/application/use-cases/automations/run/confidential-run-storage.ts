/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  confidentialStepOutline,
  isConfidentialAutomationNamed,
  withheldError,
} from '@/domain/models/app/automations/confidential-run-service'
import { hasRunEnded } from '@/domain/models/app/automations/trigger/trigger-history-service'
import { dropEndedRunHistory } from './run-history-drop'
import { toApiStatus, type EngineRunStatus } from './run-status'
import type { ExecutedStep } from './types'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * What a finalisation writes for a run of a `confidential` automation once it
 * ends (`confidential-run-service.ts`): no trigger data, step rows that keep
 * their outline only, and the withheld note for every error. Writing them so,
 * rather than writing the values and scrubbing them after, leaves no moment in
 * which the ended run's values sit on its rows; the scrub that follows
 * (`run-history-drop.ts`) clears what an earlier, paused segment wrote.
 */

/** What these helpers read of a finalisation. */
interface FinalisedRun {
  readonly source?: {
    readonly app: App
    readonly name: string
    readonly trigger?: Trigger
    /** The run's own mark, written when it started: it decides whatever the config says now. */
    readonly confidential?: boolean
    /** The caller that waited for the run: an ended run keeping no refs hands them to it. */
    readonly handRefsTo?: string | undefined
  }
  readonly engineStatus: EngineRunStatus
  readonly engineError: string | undefined
}

/** Whether the run is confidential: marked so when it started, or its automation declares it. */
export const confidentialOf = (input: FinalisedRun): boolean =>
  input.source !== undefined &&
  (input.source.confidential === true ||
    isConfidentialAutomationNamed(input.source.app, input.source.name))

/** Whether this finalisation ends a run of a confidential automation: its values are not kept. */
export const confidentialEnd = (input: FinalisedRun): boolean =>
  confidentialOf(input) && hasRunEnded(toApiStatus(input.engineStatus))

/**
 * A `computer` step as a confidential run keeps it: its duration alone,
 * nothing of the files it named ([internal ref] D6). Other steps are left to
 * {@link withheldStepRow}.
 */
export const outlinedComputerStep = (step: ExecutedStep): ExecutedStep =>
  step.type === 'computer' && step.output !== undefined
    ? { ...step, output: { durationMs: step.durationMs ?? 0 } }
    : step

/**
 * A step row as a confidential run keeps it: its outline, a command step's
 * exit code and duration (`confidentialStepOutline`), and the withheld note
 * for any error.
 */
export const withheldStepRow = <
  R extends {
    readonly error?: string | undefined
    readonly clientError?: string | undefined
    readonly output?: unknown
  },
>(
  row: Readonly<R>
): Omit<R, 'input' | 'output' | 'logs' | 'reads' | 'nested'> & { readonly output?: unknown } => {
  const {
    input: _input,
    output: _output,
    logs: _logs,
    reads: _reads,
    nested: _nested,
    ...outline
  } = row as R & Record<'input' | 'output' | 'logs' | 'reads' | 'nested', unknown>
  const kept = confidentialStepOutline(row.output)
  return {
    ...outline,
    ...(kept === undefined ? {} : { output: kept }),
    ...(row.error === undefined ? {} : { error: withheldError(true, row.error) }),
    ...(row.clientError === undefined ? {} : { clientError: withheldError(true, row.clientError) }),
  } as Omit<R, 'input' | 'output' | 'logs' | 'reads' | 'nested'> & { readonly output?: unknown }
}

/** The run error as the row keeps it: the withheld note once a confidential run ends. */
export const errorOverlay = (input: FinalisedRun): { readonly error?: string } => {
  const error = withheldError(confidentialEnd(input), input.engineError)
  return error === undefined ? {} : { error }
}

/** The error, and no trigger data once a confidential run ends. */
export const withheldOverlay = (
  input: FinalisedRun
): { readonly error?: string; readonly triggerData?: null } => ({
  ...(confidentialEnd(input) ? { triggerData: null } : {}),
  ...errorOverlay(input),
})

/** What an ended run keeps no longer, by its trigger's history level and its automation. */
export const dropEndedHistoryOf = (
  input: FinalisedRun & { readonly runId: string }
): Effect.Effect<void, never, AutomationRunRepository> =>
  dropEndedRunHistory(
    input.source?.trigger,
    input.engineStatus,
    { id: input.runId, handRefsTo: input.source?.handRefsTo },
    confidentialOf(input)
  ).pipe(Effect.withSpan('automations.drop-ended-history-of'))
