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
 * restored from their rows, with what the rows replaced put back from the
 * cursor, so `{{steps.<earlier>.…}}` reads what it read.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  changedWhileWaitingError,
  matchResumeFrames,
  type KeptForResume,
  type ResumeCursor,
} from '@/domain/models/app/automations/run-resume-cursor-service'
import { resumedWaitOutput, type ContainerResume } from '../action-handlers/run-park'
import {
  heldOutputOf,
  outputsOfStored,
  readStoredNested,
  toleratedInStored,
  type StoredNestedStep,
} from './nested-step-record'
import { hiddenOf, readHidden, withStoredReplaced } from './replaced-in-record'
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

const asObject = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  isRecord(value) ? value : undefined

/**
 * A step row as the stored-step readers take it, with what its record replaced:
 * the values a waiting run `kept`, or a mark where none was.
 */
const asStored = (row: PersistedStep, kept: KeptForResume['kept'] = []): StoredNestedStep => {
  const own = kept.filter((value) => value.row === row.stepIndex)
  return withStoredReplaced<StoredNestedStep>(
    {
      name: row.actionName,
      type: '',
      status: row.status === 'failed' ? 'failed' : 'completed',
      output: row.output,
      ...readHidden(asObject(row.nested)),
      ...readStoredNested(row.nested),
    },
    new Map(own.map(({ at, value }) => [at, value] as const))
  )
}

/** The outputs a step a replay passed over still holds for the next one, by step name. */
const passedOverIn = (row: PersistedStep) => {
  const held = asObject(asObject(row.nested)?.['passedOver'])
  return held === undefined
    ? {}
    : (asObject(
        heldOutputOf(withStoredReplaced({ output: held['output'], ...readHidden(held) }, new Map()))
      ) as ResumeSegmentPlan['seedOutputs'])
}

/**
 * What the steps before the paused one leave the resumed run: their outputs,
 * as the run held them, and the failures among them — each was followed by
 * another step, so each was tolerated.
 */
const beforeThePark = (rows: readonly PersistedStep[], kept?: KeptForResume['kept']) => {
  const before = rows.map((row) => asStored(row, kept))
  const passedOver = rows.reduce<ResumeSegmentPlan['seedOutputs']>(
    (outputs, row) => ({ ...outputs, ...passedOverIn(row) }),
    {}
  )
  return {
    seed: { ...passedOver, ...outputsOfStored(before) },
    priorTolerated: toleratedInStored(before, false),
  }
}

/** What a container the run re-enters held: its output and the steps inside it. */
const priorOf = (row: PersistedStep, kept: KeptForResume['kept']): ContainerResume['prior'] => {
  const { paths, iterations, ...own } = asStored(row, kept)
  return {
    output: heldOutputOf(own),
    nested: {
      ...(paths === undefined ? {} : { paths }),
      ...(iterations === undefined ? {} : { iterations }),
    },
  }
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

/**
 * The row a resumed wait step is rewritten to. The places its park replaced
 * stay named beside it, so that `***` in an answer reads as it was written.
 */
const waitRowOf = (
  row: PersistedStep,
  output: Readonly<Record<string, unknown>>
): CreateStepInput => ({
  ...waitPlacesOf(row, output),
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

const waitPlacesOf = (row: PersistedStep, output: Readonly<Record<string, unknown>>) => {
  const places = hiddenOf({ ...asStored(row), output })
  return places.hidden === undefined ? {} : { nested: places }
}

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
  const { seed, priorTolerated } = beforeThePark(steps.slice(0, pausedIndex), cursor.kept)
  if (inner.length === 0) {
    const waited = (left: unknown) => answer ?? resumedWaitOutput(action, left, resumedAt)
    const segment: ResumeSegmentPlan = {
      actions: actions.slice(position + 1),
      sequence: actions,
      base: position + 1,
      pausedRow: paused.stepIndex,
      seedOutputs: {
        ...seed,
        [frame.step]: waited(heldOutputOf(asStored(paused, cursor.kept))),
      },
      waitRow: waitRowOf(paused, waited(paused.output)),
      priorTolerated,
    }
    return { kind: 'resume', segment }
  }
  const prior = priorOf(paused, cursor.kept)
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
  /** What the run kept to go on with, from its cursor. */
  readonly kept?: KeptForResume['kept']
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
  const { seed, priorTolerated } = beforeThePark(steps.slice(0, pausedIndex), input.kept)
  const frame = { step: paused.actionName, index: stepIndex }
  const prior = priorOf(paused, input.kept)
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
