/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A run as the reach judgement reads it (`run-step-reach.ts`), and the reads
 * that load one from the run store. Each read fails closed: a run the store
 * cannot answer reads as `undefined`, which the judgement holds beyond every
 * reader.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type PersistedRun,
  type PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'

/** A step as the judgement reads it. */
export interface JudgedStep {
  readonly name: string
  readonly status: string
  readonly output: unknown
  /** What the step recorded reading as it ran, raw (`recordedReadsOf`). */
  readonly reads?: unknown
}

/** A run as the judgement reads it. */
export interface JudgedRun {
  readonly automationName: string
  /** The name of the trigger entry that started it; `null`/omitted, the first entry. */
  readonly triggerName?: string | null
  readonly triggerData?: unknown
  /** The run that handed this one its trigger data, raw (`parseRelay`). */
  readonly relay?: unknown
  /** When its values were erased with an account: it then judges nothing it fed. */
  readonly valuesErasedAt?: string | null
  readonly steps: ReadonlyArray<JudgedStep>
}

/** A judged run whose steps also carry what they ran in a path or a loop, raw. */
export type ReadRun = Omit<JudgedRun, 'steps'> & {
  readonly steps: ReadonlyArray<
    JudgedStep & {
      readonly nested?: unknown
      readonly error?: string | null
      readonly clientError?: string | null
    }
  >
}

/** A persisted run and its steps as the judgement reads them. */
export const judgedRunOf = (run: PersistedRun, steps: readonly PersistedStep[]): ReadRun => ({
  automationName: run.automationName,
  triggerName: run.triggerName,
  triggerData: run.triggerData,
  relay: run.relay,
  valuesErasedAt: run.valuesErasedAt,
  steps: steps.map((step) => ({
    name: step.actionName,
    status: step.status,
    output: step.output,
    reads: step.reads,
    nested: step.nested,
    error: step.error,
    clientError: step.clientError,
  })),
})

/** A run and its steps as the store holds them, or `undefined` when it cannot be read. */
export const loadJudgedRun = (
  runId: string
): Effect.Effect<JudgedRun | undefined, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run === undefined) return undefined
    const steps = yield* repo.findStepsByRunId(runId)
    return {
      automationName: run.automationName,
      triggerName: run.triggerName,
      triggerData: run.triggerData,
      relay: run.relay,
      valuesErasedAt: run.valuesErasedAt,
      steps: steps.map((step) => ({
        name: step.actionName,
        status: step.status,
        output: step.output,
        reads: step.reads,
      })),
    }
  }).pipe(
    Effect.withSpan('automations.load-judged-run'),
    // effect-swallow: fails closed, a run that cannot be read is beyond every reader
    Effect.catchCause(() => Effect.undefined)
  )

/** The run a request to sign pauses, with its steps as judged, or `undefined`. */
export const loadRequestRun = (
  runId: string
): Effect.Effect<
  { readonly run: PersistedRun; readonly judged: ReadRun } | undefined,
  never,
  AutomationRunRepository
> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const run = yield* repo.findById(runId)
    if (run === undefined) return undefined
    return { run, judged: judgedRunOf(run, yield* repo.findStepsByRunId(runId)) }
  }).pipe(
    Effect.withSpan('automations.load-request-run'),
    // effect-swallow: fails closed, a run that cannot be read shows no message
    Effect.catchCause(() => Effect.undefined)
  )
