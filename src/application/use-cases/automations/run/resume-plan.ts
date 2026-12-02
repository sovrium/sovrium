/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a run parked on a long wait continues: its plan, read from its resume
 * cursor, its step rows and the CURRENT configuration.
 *
 * The cursor's frames are matched by step name and container kind
 * (`matchResumeFrames`); any frame that no longer matches cancels the run.
 * Otherwise the run continues IN ITS OWN ROW from the paused top-level step:
 *
 *   - paused on a top-level wait step, it runs the steps after it, as the
 *     current configuration lists them, the wait step's row gaining
 *     `resumedAt`;
 *   - paused inside a loop or a path, it re-enters that container where it
 *     stood (a {@link ContainerResume}), its `waiting` row completed by the
 *     container's new record, then runs the steps after it.
 *
 * Either way the steps before the park are never run again: their outputs are
 * restored from their rows, so `{{steps.<earlier>.…}}` reads what it read.
 */

import {
  changedWhileWaitingError,
  matchResumeFrames,
  type ResumeCursor,
} from '@/domain/models/app/automations/run-resume-cursor-service'
import { resumedWaitOutput, type ContainerResume } from '../action-handlers/run-park'
import {
  outputsOfStored,
  readStoredNested,
  toleratedInStored,
  type StoredNestedStep,
} from './nested-step-record'
import type {
  CreateStepInput,
  PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'

type RawAction = Readonly<Record<string, unknown>>

/** A resume the run can make. */
export interface ResumeSegmentPlan {
  /** The actions the segment runs, from its first. */
  readonly actions: readonly RawAction[]
  /**
   * The whole top-level sequence `actions` is the tail of, from `base` on: a
   * `flow/goto` after the pause jumps back to a step before it in this list.
   */
  readonly sequence: readonly RawAction[]
  /** The position of the first one in the run's actions. */
  readonly base: number
  /** The row of the top-level step the run paused on. */
  readonly pausedRow: number
  /** Outputs the segment starts with, by step name. */
  readonly seedOutputs: Readonly<Record<string, Record<string, unknown>>>
  /** Paused on a top-level wait: its row, completed with `resumedAt`. */
  readonly waitRow?: CreateStepInput
  /** Paused inside a loop or a path: how it re-enters. */
  readonly container?: ContainerResume
  /**
   * Failures `continueOnError` let the run go past before it parked, at any
   * depth: the resumed run still ends `completed-with-errors` for them.
   */
  readonly priorTolerated: number
}

/** The plan, or why the run is cancelled instead. */
export type ResumePlan =
  | { readonly kind: 'resume'; readonly segment: ResumeSegmentPlan }
  | { readonly kind: 'cancel'; readonly error: string }

/** A step row as the stored-step readers take it. */
const asStored = (row: PersistedStep): StoredNestedStep => ({
  name: row.actionName,
  type: '',
  status: row.status === 'failed' ? 'failed' : 'completed',
  output: row.output,
  ...readStoredNested(row.nested),
})

/**
 * What the steps before the paused one leave the resumed run: their outputs,
 * and the failures among them — each was followed by another step, so each
 * was tolerated.
 */
const beforeThePark = (rows: readonly PersistedStep[]) => {
  const before = rows.map(asStored)
  return { seed: outputsOfStored(before), priorTolerated: toleratedInStored(before, false) }
}

/**
 * The failures `continueOnError` let the stored steps `rows` go past, at any
 * depth — what a run resumed past them (a park, an approval) still owes its
 * `completed-with-errors`.
 */
export const toleratedInRows = (rows: readonly PersistedStep[]): number =>
  beforeThePark(rows).priorTolerated

/**
 * The outputs the stored steps `rows` leave a run that resumes after them (a
 * replay), by step name: what `{{<earlier step>.…}}` read in the run they ran in.
 */
export const outputsOfRows = (
  rows: readonly PersistedStep[]
): Readonly<Record<string, Record<string, unknown>>> => beforeThePark(rows).seed

/** The row a resumed wait step is rewritten to. */
const waitRowOf = (
  row: PersistedStep,
  output: Readonly<Record<string, unknown>>
): CreateStepInput => ({
  actionName: row.actionName,
  stepIndex: row.stepIndex,
  status: row.status,
  input: row.input ?? undefined,
  output,
  ...(row.error === null ? {} : { error: row.error }),
  ...(row.logs === null ? {} : { logs: row.logs }),
  ...(row.reads === null ? {} : { reads: row.reads }),
  ...(row.clientError === null ? {} : { clientError: row.clientError }),
})

/** Plan the resume of a parked run against `actions`, its current configuration. */
export const planResume = (input: {
  readonly actions: readonly RawAction[]
  readonly cursor: ResumeCursor
  readonly steps: readonly PersistedStep[]
  readonly resumedAt: string
  /** A resolved approval's answer, which its step reads in place of a wait's output. */
  readonly answer?: Readonly<Record<string, unknown>>
}): ResumePlan => {
  const { actions, cursor, steps, resumedAt, answer } = input
  const match = matchResumeFrames(actions, cursor.frames)
  if (!match.ok) return { kind: 'cancel', error: changedWhileWaitingError(match) }
  const [frame, ...inner] = cursor.frames
  const position = match.positions[0] ?? 0
  const pausedIndex = steps.findLastIndex((row) => row.actionName === frame?.step)
  const paused = steps[pausedIndex]
  const action = actions[position]
  if (frame === undefined || paused === undefined || action === undefined) {
    return { kind: 'cancel', error: 'The run could not find where it paused.' }
  }
  const { seed, priorTolerated } = beforeThePark(steps.slice(0, pausedIndex))
  if (inner.length === 0) {
    const output = answer ?? resumedWaitOutput(action, paused.output, resumedAt)
    const segment: ResumeSegmentPlan = {
      actions: actions.slice(position + 1),
      sequence: actions,
      base: position + 1,
      pausedRow: paused.stepIndex,
      seedOutputs: { ...seed, [frame.step]: output },
      waitRow: waitRowOf(paused, output),
      priorTolerated,
    }
    return { kind: 'resume', segment }
  }
  const prior = { output: paused.output, nested: readStoredNested(paused.nested) }
  const answered = answer === undefined ? {} : { answer }
  const container: ContainerResume = { frame, inner, prior, resumedAt, ...answered }
  const segment: ResumeSegmentPlan = {
    actions: actions.slice(position),
    sequence: actions,
    base: position,
    pausedRow: paused.stepIndex,
    seedOutputs: seed,
    container,
    priorTolerated,
  }
  return { kind: 'resume', segment }
}

/**
 * Plan the resume of a run paused INSIDE a `browser/run` step for a person's
 * confirmation: the segment re-enters that step (at `stepIndex`) with its
 * paused row's output, so the step takes its held browser back and clicks.
 */
export const planConfirmationResume = (input: {
  readonly actions: readonly RawAction[]
  readonly steps: readonly PersistedStep[]
  readonly stepIndex: number
  readonly resumedAt: string
}): ResumePlan => {
  const { actions, steps, stepIndex, resumedAt } = input
  const action = actions[stepIndex]
  const pausedIndex = steps.findLastIndex((row) => row.stepIndex === stepIndex)
  const paused = steps[pausedIndex]
  if (action === undefined || paused === undefined || paused.actionName !== action['name']) {
    return {
      kind: 'cancel',
      error: 'The automation changed while the run waited for its confirmation.',
    }
  }
  const { seed, priorTolerated } = beforeThePark(steps.slice(0, pausedIndex))
  const frame = { step: paused.actionName, index: stepIndex }
  const prior = { output: paused.output, nested: readStoredNested(paused.nested) }
  const segment: ResumeSegmentPlan = {
    actions: actions.slice(stepIndex),
    sequence: actions,
    base: stepIndex,
    pausedRow: paused.stepIndex,
    seedOutputs: seed,
    container: { frame, inner: [], prior, resumedAt },
    priorTolerated,
  }
  return { kind: 'resume', segment }
}
