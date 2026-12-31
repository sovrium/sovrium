/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planReplay } from './replay-plan'
import type { PersistedStep } from '@/application/ports/repositories/automations/automation-run-repository'

const actions = [{ name: 'read' }, { name: 'email' }, { name: 'file' }]

/** Stored rows, `name:status`, a completed one keeping `{ of: name }`. */
const rows = (...steps: readonly string[]): readonly PersistedStep[] =>
  steps.map((step, stepIndex) => {
    const [actionName = '', status = ''] = step.split(':')
    const output = status === 'completed' ? { of: actionName } : null
    return { actionName, status, stepIndex, output, nested: null } as unknown as PersistedStep
  })

const failed = { status: 'failed', rolledBack: false, stoppedInside: false }
const stopped = { ...failed, stoppedInside: true }
const skippedOf = (...args: Parameters<typeof planReplay>) => [
  ...planReplay(...args).skipActionNames,
]

describe('planReplay', () => {
  test('resumes at the step that failed, handing it what the ones before produced', () => {
    const plan = planReplay(actions, rows('read:completed', 'email:failed', 'file:skipped'), failed)

    expect([...plan.skipActionNames]).toEqual(['read'])
    expect(Object.keys(plan.seedOutputs)).toEqual(['read'])
  })

  test('resumes at the step a timeout interrupted', () => {
    const steps = rows('read:completed', 'email:skipped', 'file:skipped')

    expect(skippedOf(actions, steps, { ...failed, status: 'timed-out' })).toEqual(['read'])
  })

  test('runs no step of a run nothing failed in, nor of one whose step is gone', () => {
    const all = ['read', 'email', 'file']

    expect(skippedOf(actions, rows('read:completed'), { ...failed, status: 'completed' })).toEqual(
      all
    )
    expect(skippedOf(actions, rows('gone:failed'), failed)).toEqual(all)
  })

  test('runs every step again once their writes were undone', () => {
    const undone = { ...failed, rolledBack: true }

    expect(skippedOf(actions, rows('read:completed', 'email:failed'), undone)).toEqual([])
  })
})

describe('planReplay, of a run closed on an internal error', () => {
  test('resumes at the step it was in, which no row records', () => {
    const plan = planReplay(actions, rows('read:completed', 'email:completed'), stopped)

    expect([...plan.skipActionNames]).toEqual(['read', 'email'])
    expect(Object.keys(plan.seedOutputs)).toEqual(['read', 'email'])
    expect(skippedOf(actions, [], stopped)).toEqual([])
  })

  test('goes past a failure the run had tolerated, and still owes it', () => {
    const plan = planReplay(actions, rows('read:failed', 'email:completed'), stopped)

    expect([...plan.skipActionNames]).toEqual(['read', 'email'])
    expect(plan.priorTolerated).toBe(1)
  })

  test('makes a jump back again rather than going past it', () => {
    const jumping = [...actions, { name: 'again', type: 'flow', operator: 'goto' }, { name: 'end' }]
    const steps = rows('read:completed', 'email:completed', 'file:completed', 'again:completed')

    expect(skippedOf(jumping, steps, stopped)).toEqual(['read', 'email', 'file'])
  })

  test('reads its rows as any other run once every action had settled, or the last is gone', () => {
    const settled = rows('read:completed', 'email:failed', 'file:skipped')

    expect(skippedOf(actions, settled, stopped)).toEqual(['read'])
    expect(skippedOf(actions, rows('gone:completed'), stopped)).toEqual(['read', 'email', 'file'])
  })

  test('runs every step again once their writes were undone', () => {
    const undone = { ...stopped, rolledBack: true }

    expect(skippedOf(actions, rows('read:completed'), undone)).toEqual([])
  })
})
