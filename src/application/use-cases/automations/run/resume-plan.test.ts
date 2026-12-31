/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { outputsOfRows, planResume, toleratedInRows } from './resume-plan'
import type { PersistedStep } from '@/application/ports/repositories/automations/automation-run-repository'

const row = (
  stepIndex: number,
  actionName: string,
  fields: Partial<Pick<PersistedStep, 'status' | 'output' | 'nested'>> = {}
): PersistedStep => ({
  id: `step-${stepIndex}`,
  runId: 'run-1',
  actionName,
  stepIndex,
  status: 'completed',
  input: null,
  output: {},
  startedAt: null,
  completedAt: null,
  durationMs: null,
  error: null,
  logs: null,
  reads: null,
  nested: null,
  clientError: null,
  ...fields,
})

/** A loop whose ping failed on both items, each tolerated by `continueOnError`. */
const loopRow = row(0, 'syncContacts', {
  output: { results: [{}, {}], failed: 0 },
  nested: {
    iterations: [0, 1].map((index) => ({
      index,
      steps: [{ name: 'pingCrm', type: 'http', status: 'failed' }],
    })),
  },
})

/** A path whose chosen branch's ping failed, tolerated. */
const pathRow = row(1, 'routeBySegment', {
  nested: {
    paths: [{ name: 'clients', steps: [{ name: 'pingCrm', type: 'http', status: 'failed' }] }],
  },
})

const actions = [
  { name: 'syncContacts', type: 'loop', operator: 'each' },
  { name: 'routeBySegment', type: 'path', operator: 'branch' },
  { name: 'pingCrm', type: 'http', operator: 'get', continueOnError: true },
  { name: 'pause', type: 'delay', operator: 'wait' },
  { name: 'recordMailing', type: 'record', operator: 'create' },
]

const resumeAfter = (steps: readonly PersistedStep[]) =>
  planResume({
    actions,
    cursor: { v: 1, frames: [{ step: 'pause', index: 3 }] },
    steps,
    resumedAt: '2026-10-09T08:00:00.000Z',
  })

describe('planResume', () => {
  test('counts failures tolerated inside a loop item and a path before the park', () => {
    const plan = resumeAfter([loopRow, pathRow, row(2, 'pingCrm'), row(3, 'pause')])
    expect(plan.kind).toBe('resume')
    if (plan.kind !== 'resume') return
    expect(plan.segment.priorTolerated).toBe(3)
    expect(plan.segment.actions.map((action) => action.name)).toEqual(['recordMailing'])
    // The whole sequence, so a `flow/goto` after the wait can jump back before it.
    expect(plan.segment.sequence.map((action) => action.name)).toEqual([
      'syncContacts',
      'routeBySegment',
      'pingCrm',
      'pause',
      'recordMailing',
    ])
    expect(plan.segment.base).toBe(4)
  })

  test('counts a tolerated top-level failure, and none when every step succeeded', () => {
    const failed = resumeAfter([row(2, 'pingCrm', { status: 'failed' }), row(3, 'pause')])
    const clean = resumeAfter([row(2, 'pingCrm'), row(3, 'pause')])
    expect(failed.kind === 'resume' && failed.segment.priorTolerated).toBe(1)
    expect(clean.kind === 'resume' && clean.segment.priorTolerated).toBe(0)
  })
})

describe('toleratedInRows', () => {
  test('counts the tolerated failures of stored rows at every depth', () => {
    expect(toleratedInRows([loopRow, pathRow, row(2, 'pingCrm', { status: 'failed' })])).toBe(4)
    expect(toleratedInRows([row(0, 'pingCrm')])).toBe(0)
  })
})

describe('outputsOfRows', () => {
  test('maps each stored step to its recorded output, by name', () => {
    const rows = [
      row(0, 'recordOrder', { output: { id: 7 } }),
      row(1, 'issueTicket', { output: { ticket: 'T-1' } }),
    ]
    expect(outputsOfRows(rows)).toEqual({ recordOrder: { id: 7 }, issueTicket: { ticket: 'T-1' } })
  })

  test('leaves out a step that recorded no object output', () => {
    expect(outputsOfRows([row(0, 'notify', { output: null })])).toEqual({})
  })
})
