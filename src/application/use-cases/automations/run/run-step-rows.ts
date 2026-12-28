/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The step rows a run's finalisation and its resumed segments store (`run-persistence.ts`). */

import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import { storedAttemptErrorsOf, storedNestedOf } from './nested-step-record'
import { hiddenOf, passedOverColumn } from './replaced-in-record'
import { toApiStepStatus } from './run-status'
import { stepWindowColumns } from './step-window'
import type { ExecutedStep } from './types'

/**
 * What a step's row keeps of what ran inside it (`nested-step-record.ts`): the
 * steps a path or a loop ran, what its attempts show its run's starter, and
 * where its output stands masked (`replaced-in-record.ts`).
 */
const nestedColumn = (step: ExecutedStep): { readonly nested?: unknown } => {
  const nested = {
    ...storedNestedOf(step),
    ...storedAttemptErrorsOf(step),
    ...hiddenOf(step),
    ...passedOverColumn(step),
  }
  return Object.keys(nested).length === 0 ? {} : { nested }
}

/** The CreateStepInput[] shared by `finaliseRun`'s primary path and its fallback insert. */
export const buildStepsInput = (
  steps: ReadonlyArray<ExecutedStep>,
  startedAt: Readonly<Date>,
  finishedAt: Readonly<Date>,
  base = 0
) =>
  steps.map((step, index) => ({
    actionName: step.name,
    stepIndex: base + index,
    status: toApiStepStatus(step.status),
    ...(step.props !== undefined ? { input: step.props as unknown } : {}),
    ...(step.output !== undefined ? { output: step.output as unknown } : {}),
    ...(step.logs !== undefined ? { logs: step.logs } : {}),
    ...(step.reads !== undefined ? { reads: step.reads } : {}),
    ...nestedColumn(step),
    ...stepWindowColumns(step, startedAt, finishedAt, onDevTimeline),
    ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
    ...(step.error !== undefined ? { error: step.error } : {}),
    ...(step.clientError !== undefined ? { clientError: step.clientError } : {}),
  }))

/** The row a step record is stored as, at position `stepIndex` of its run. */
export const stepRowOf = (step: ExecutedStep, stepIndex: number, at: Readonly<Date>) =>
  buildStepsInput([step], onDevTimeline(at), onDevTimeline(at), stepIndex)[0] as NonNullable<
    ReturnType<typeof buildStepsInput>[number]
  >
