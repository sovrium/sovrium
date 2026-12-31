/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The column values a run's insert and its steps' inserts write (`automation-run-repository-live.ts`). */

import {
  storedWithheldOf,
  type RunWithheldValues,
} from '@/domain/models/app/automations/run-withheld-values-service'
import type {
  CreateRunInput,
  CreateStepInput,
} from '@/application/ports/repositories/automations/automation-run-repository'

/** What a run's row withholds of the data that started it, when a write says so. */
export const withheldColumn = (withheld: RunWithheldValues | undefined) =>
  withheld === undefined ? {} : { handedValues: storedWithheldOf(withheld) ?? null }

/** The optional-column overlay for a run insert, out of `create` for its complexity. */
export const runInsertOptionals = (input: Readonly<CreateRunInput>) => ({
  ...(input.triggerData !== undefined ? { triggerData: input.triggerData as object } : {}),
  ...(input.triggeredByUserId !== undefined ? { triggeredByUserId: input.triggeredByUserId } : {}),
  ...(input.startedByHand === true ? { startedByHand: true } : {}),
  startedAsGuest: input.startedAsGuest === true,
  confidential: input.confidential === true,
  ...(input.triggerName !== undefined ? { triggerName: input.triggerName } : {}),
  ...(input.relay !== undefined ? { relay: input.relay as object } : {}),
  organizationId: input.organizationId, // undefined leaves NULL: a run of no organisation
  origin: input.origin, // undefined leaves the column NULL
  rootRunId: input.rootRunId,
  messageRunId: input.messageRunId, // the run the message it goes back to started
  id: input.id, // a mail chain's root, minted beforehand; undefined takes the default
  ...withheldColumn(input.withheld),
  writeMark: input.writeMark, // its mutation id while it may go on; undefined leaves NULL
  ...(input.startedAt !== undefined ? { startedAt: input.startedAt } : {}),
  ...(input.completedAt !== undefined ? { completedAt: input.completedAt } : {}),
  ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {}),
  ...(input.error !== undefined ? { error: input.error } : {}),
})

/** A step's recorded extras — what it logged, read and ran, and its client error — when set. */
const stepRecordColumns = (step: CreateStepInput) => ({
  ...(step.logs !== undefined ? { logs: step.logs as object } : {}),
  ...(step.reads !== undefined ? { reads: step.reads as object } : {}),
  ...(step.nested !== undefined ? { nested: step.nested as object } : {}),
  ...(step.clientError !== undefined ? { clientError: step.clientError } : {}),
})

export const stepValues = (runId: string, steps: readonly CreateStepInput[]) =>
  steps.map((step) => ({
    runId,
    actionName: step.actionName,
    stepIndex: step.stepIndex,
    status: step.status,
    ...(step.input !== undefined ? { input: step.input as object } : {}),
    ...(step.output !== undefined ? { output: step.output as object } : {}),
    ...(step.startedAt !== undefined ? { startedAt: step.startedAt } : {}),
    ...(step.completedAt !== undefined ? { completedAt: step.completedAt } : {}),
    ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
    ...(step.error !== undefined ? { error: step.error } : {}),
    ...stepRecordColumns(step),
  }))
