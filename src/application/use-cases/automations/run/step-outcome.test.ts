/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { foldOutcome } from './step-outcome'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator, type StepContext } from './types'
import type { ActionOutcome } from '../action-handlers'
import type { App } from '@/domain/models/app'

/**
 * The run's output after a jump: built from the latest pass of each step, so a
 * step whose later pass failed under `continueOnError` lends none of its first
 * pass's keys, and a run that pauses after a jump folds the same way.
 */

const ctx = { app: { name: 'parcel-desk' } as unknown as App, variableEnv: {} } as StepContext

const step = (name: string) => ({ name, type: 'code', continueOnError: true })

/** Fold the passes in order, each a step name and its outcome. */
const run = (passes: ReadonlyArray<readonly [string, ActionOutcome]>): RunAccumulator =>
  passes.reduce(
    (acc, [name, outcome]) =>
      foldOutcome({ acc, rawAction: step(name), resolvedProps: {}, outcome, ctx }),
    EMPTY_RUN_ACCUMULATOR
  )

const succeeded = (output: Record<string, unknown>): ActionOutcome => ({
  status: 'success',
  output,
})
const failed: ActionOutcome = { status: 'failure', error: 'carrier timed out' }

describe('foldOutcome after a jump', () => {
  test('a later pass that failed takes its first-pass keys out of the run output', () => {
    const acc = run([
      ['countPass', succeeded({ pass: 1 })],
      ['fetchLabel', succeeded({ label: 'LBL-PX9-1', carrier: 'dpd' })],
      ['countPass', succeeded({ pass: 2 })],
      ['fetchLabel', failed],
    ])
    expect(acc.lastOutput).toEqual({ pass: 2 })
    expect(acc.actions['fetchLabel']).toBeUndefined()
  })

  test('a later pass that answered replaces every key of the earlier one, later steps winning', () => {
    const acc = run([
      ['fetchLabel', succeeded({ label: 'LBL-1', extra: 'first' })],
      ['checkPass', succeeded({ label: 'checked' })],
      ['fetchLabel', succeeded({ label: 'LBL-2' })],
    ])
    expect(acc.lastOutput).toEqual({ label: 'LBL-2' })
  })

  test('a first pass merges into the output as before', () => {
    const acc = run([
      ['fetchLabel', succeeded({ label: 'LBL-1' })],
      ['checkPass', succeeded({ ready: true })],
    ])
    expect(acc.lastOutput).toEqual({ label: 'LBL-1', ready: true })
  })

  test('a pause after a jump folds its output from the latest pass of each step', () => {
    const acc = run([
      ['fetchLabel', succeeded({ label: 'LBL-1' })],
      ['askManager', { status: 'success', output: { status: 'pending' }, pause: true }],
    ])
    const resumed = foldOutcome({
      acc: { ...acc, halted: false },
      rawAction: step('fetchLabel'),
      resolvedProps: {},
      outcome: failed,
      ctx,
    })
    const paused = foldOutcome({
      acc: resumed,
      rawAction: step('askManager'),
      resolvedProps: {},
      outcome: { status: 'success', output: { status: 'pending', round: 2 }, pause: true },
      ctx,
    })
    expect(paused.runStatus).toBe('waiting-approval')
    expect(paused.lastOutput).toEqual({ status: 'pending', round: 2 })
  })
})
