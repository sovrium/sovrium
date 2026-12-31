/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  automationsRunsListQuerySchema,
  automationRunAdminItemSchema,
  automationsRunsListResponseSchema,
  automationsRunsDetailParamsSchema,
  automationsRunsDetailResponseSchema,
  adminRunStepSchema,
  automationsRunsDetailWithStepsResponseSchema,
  automationRunRetryResponseSchema,
} from './runs-list'

const validRun = {
  id: '11111111-2222-4333-8444-555555555555',
  automationName: 'sync-contacts',
  status: 'completed' as const,
  triggerType: 'cron',
  triggerName: 'cron',
  triggerData: null,
  startedAt: '2026-05-09T10:00:00.000Z',
  completedAt: '2026-05-09T10:00:05.000Z',
  durationMs: 5000,
  attempt: 1,
  error: null,
}

const validAdminItem = {
  ...validRun,
  recordTable: null,
  recordId: null,
  stepsRun: 1,
  stepCount: 1,
  stepsLabel: '1 of 1',
  recordLabel: null,
  triggerLabel: 'Schedule · daily 06:00',
  invokedOnDemand: false,
  actedAs: null,
  _admin: {
    lastModifiedBy: null,
    deletedAt: null,
  },
}

describe('automationsRunsListQuerySchema', () => {
  test('applies defaults when no fields are supplied', () => {
    const result = decodeOrThrow(automationsRunsListQuerySchema)({})
    expect(result.limit).toBe(50)
    expect(result.include_deleted).toBe(false)
    expect(result.status).toBeUndefined()
    expect(result.automationName).toBeUndefined()
  })

  test('coerces include_deleted="true" to boolean true', () => {
    const result = decodeOrThrow(automationsRunsListQuerySchema)({ include_deleted: 'true' })
    expect(result.include_deleted).toBe(true)
  })

  test('accepts a fully-populated triage query', () => {
    const result = decodeOrThrow(automationsRunsListQuerySchema)({
      cursor: 'eyJ0Ijo3MTYzMDAwfQ==',
      limit: 100,
      status: 'failed',
      automationName: 'sync-contacts',
      automationId: 'auto_abc',
      submissionId: '11111111-2222-4333-8444-555555555555',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-30T23:59:59.999Z',
    })
    expect(result.status).toBe('failed')
    expect(result.automationName).toBe('sync-contacts')
    expect(result.automationId).toBe('auto_abc')
    expect(result.submissionId).toBe('11111111-2222-4333-8444-555555555555')
  })

  test('rejects an unknown status', () => {
    expect(() =>
      decodeOrThrow(automationsRunsListQuerySchema)({ status: 'paused-forever' })
    ).toThrow()
  })

  test('reads a 1-based page number from the query string, and refuses page 0 or a fraction', () => {
    expect(decodeOrThrow(automationsRunsListQuerySchema)({ page: '2', limit: '25' }).page).toBe(2)
    expect(decodeOrThrow(automationsRunsListQuerySchema)({}).page).toBeUndefined()
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ page: '0' })).toThrow()
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ page: '1.5' })).toThrow()
  })

  test('rejects a non-ISO from timestamp', () => {
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ from: 'last-week' })).toThrow()
  })

  test('takes a calendar day as either bound, as a date-range picker sends it', () => {
    const result = decodeOrThrow(automationsRunsListQuerySchema)({
      from: '2026-10-17',
      to: '2026-10-17',
    })
    expect(result.from).toBe('2026-10-17')
    expect(result.to).toBe('2026-10-17')
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ to: '17/10/2026' })).toThrow()
  })

  test('rejects an empty automationName', () => {
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ automationName: '' })).toThrow()
  })

  test('carries the trigger-name filter, and refuses an empty one', () => {
    expect(
      decodeOrThrow(automationsRunsListQuerySchema)({ triggerName: 'nightly' }).triggerName
    ).toBe('nightly')
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ triggerName: '' })).toThrow()
  })

  test('keeps the on-demand filter to exactly true or false', () => {
    expect(decodeOrThrow(automationsRunsListQuerySchema)({ onDemand: 'true' }).onDemand).toBe(
      'true'
    )
    expect(decodeOrThrow(automationsRunsListQuerySchema)({ onDemand: 'false' }).onDemand).toBe(
      'false'
    )
    expect(decodeOrThrow(automationsRunsListQuerySchema)({}).onDemand).toBeUndefined()
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ onDemand: 'sometimes' })).toThrow()
  })

  test('keeps the routine filter to exactly true or false, and leaves it absent by default', () => {
    expect(decodeOrThrow(automationsRunsListQuerySchema)({ routine: 'true' }).routine).toBe('true')
    expect(decodeOrThrow(automationsRunsListQuerySchema)({ routine: 'false' }).routine).toBe(
      'false'
    )
    expect(decodeOrThrow(automationsRunsListQuerySchema)({}).routine).toBeUndefined()
    expect(() => decodeOrThrow(automationsRunsListQuerySchema)({ routine: 'all' })).toThrow()
  })
})

describe('automationRunAdminItemSchema', () => {
  test('accepts a public run extended with the canonical _admin envelope', () => {
    const result = decodeOrThrow(automationRunAdminItemSchema)(validAdminItem)
    expect(result.automationName).toBe('sync-contacts')
  })

  test('names the account the run acted as, or none', () => {
    const actedAs = { email: 'maya@desk.example', name: 'Maya Laurent' }
    expect(
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, actedAs }).actedAs
    ).toEqual(actedAs)
    const { actedAs: _absent, ...withoutActedAs } = validAdminItem
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(withoutActedAs)).toThrow()
  })

  test('rejects an item missing the _admin envelope', () => {
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(validRun)).toThrow()
  })

  test('rejects an item with a non-UUID id', () => {
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, id: 'not-a-uuid' })
    ).toThrow()
  })

  test('rejects an item with an unknown status', () => {
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, status: 'paused-forever' })
    ).toThrow()
  })
})

/** The count facts every list response carries, here for a one-run result. */
const oneRunFacts = {
  appliedRoutine: false,
  total: 1,
  counts: { failed: 0, waiting: 0 },
  resultSummary: '1 run',
}

describe('automationsRunsListResponseSchema', () => {
  test('accepts a populated page with a non-null next cursor', () => {
    const result = decodeOrThrow(automationsRunsListResponseSchema)({
      items: [validAdminItem],
      nextCursor: 'eyJ0Ijo3MTYzMDAwfQ==',
      ...oneRunFacts,
    })
    expect(result.items).toHaveLength(1)
    expect(result.nextCursor).toBe('eyJ0Ijo3MTYzMDAwfQ==')
  })

  test('accepts an empty page with null cursor (end of stream)', () => {
    const result = decodeOrThrow(automationsRunsListResponseSchema)({
      items: [],
      nextCursor: null,
      appliedRoutine: false,
      total: 0,
      counts: { failed: 0, waiting: 0 },
      resultSummary: '0 runs',
    })
    expect(result.items).toEqual([])
    expect(result.nextCursor).toBeNull()
  })

  test('rejects a response missing nextCursor', () => {
    expect(() =>
      decodeOrThrow(automationsRunsListResponseSchema)({ items: [validAdminItem], ...oneRunFacts })
    ).toThrow()
  })

  test('counts every matching run across pages, with the failed and waiting ones and their sentence', () => {
    const result = decodeOrThrow(automationsRunsListResponseSchema)({
      items: [validAdminItem],
      nextCursor: null,
      appliedRoutine: true,
      total: 35,
      counts: { failed: 3, waiting: 1 },
      resultSummary: '35 runs · 3 failed · 1 waiting',
    })
    expect(result.total).toBe(35)
    expect(result.counts).toEqual({ failed: 3, waiting: 1 })
    expect(result.resultSummary).toBe('35 runs · 3 failed · 1 waiting')
  })

  test('echoes the routine value applied, and requires it', () => {
    const { appliedRoutine: _applied, ...withoutRoutine } = oneRunFacts
    expect(
      decodeOrThrow(automationsRunsListResponseSchema)({
        items: [],
        nextCursor: null,
        ...oneRunFacts,
        appliedRoutine: true,
      }).appliedRoutine
    ).toBe(true)
    expect(() =>
      decodeOrThrow(automationsRunsListResponseSchema)({
        items: [],
        nextCursor: null,
        ...withoutRoutine,
      })
    ).toThrow()
  })

  test('requires the total, the counts and the summary, and refuses a negative count', () => {
    const { total: _total, ...withoutTotal } = oneRunFacts
    expect(() =>
      decodeOrThrow(automationsRunsListResponseSchema)({
        items: [],
        nextCursor: null,
        ...withoutTotal,
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(automationsRunsListResponseSchema)({
        items: [],
        nextCursor: null,
        ...oneRunFacts,
        counts: { failed: -1, waiting: 0 },
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(automationsRunsListResponseSchema)({
        items: [],
        nextCursor: null,
        ...oneRunFacts,
        resultSummary: '',
      })
    ).toThrow()
  })
})

describe('automationsRunsDetailParamsSchema', () => {
  test('accepts a UUID runId', () => {
    const result = decodeOrThrow(automationsRunsDetailParamsSchema)({
      runId: '11111111-2222-4333-8444-555555555555',
    })
    expect(result.runId).toBe('11111111-2222-4333-8444-555555555555')
  })

  test('rejects a non-UUID runId', () => {
    expect(() =>
      decodeOrThrow(automationsRunsDetailParamsSchema)({ runId: 'not-a-uuid' })
    ).toThrow()
  })
})

describe('automationsRunsDetailResponseSchema', () => {
  test('accepts the same shape as a list item', () => {
    const result = decodeOrThrow(automationsRunsDetailResponseSchema)(validAdminItem)
    expect(result.id).toBe('11111111-2222-4333-8444-555555555555')
  })
})

describe('adminRunStepSchema', () => {
  const validStep = {
    index: 0,
    name: 'noteUpdate',
    status: 'completed',
    input: { note: 'hello' },
    output: { ok: true },
    error: null,
    logs: [] as ReadonlyArray<{ level: string; message: string }>,
  }

  test('accepts a step carrying its position in the run', () => {
    expect(decodeOrThrow(adminRunStepSchema)(validStep)).toMatchObject({ index: 0 })
  })

  test('rejects a step with no index — the rail cannot number what it is not told', () => {
    // `index` is a REQUIRED fact, not an optional decoration. An optional one
    // would resolve to an empty string in a `$record.index` template, which is
    // indistinguishable on the page from a step that genuinely has no number.
    const { index: _dropped, ...withoutIndex } = validStep
    expect(() => decodeOrThrow(adminRunStepSchema)(withoutIndex)).toThrow()
  })

  test('rejects a non-numeric index', () => {
    expect(() => decodeOrThrow(adminRunStepSchema)({ ...validStep, index: '0' })).toThrow()
  })

  test('carries when the step ran, and null for a step that never did', () => {
    const timed = {
      ...validStep,
      startedAt: '2026-05-09T10:00:01.000Z',
      completedAt: '2026-05-09T10:00:01.180Z',
      durationMs: 180,
    }
    expect(decodeOrThrow(adminRunStepSchema)(timed)).toMatchObject({ durationMs: 180 })
    const never = { ...validStep, startedAt: null, completedAt: null, durationMs: null }
    expect(decodeOrThrow(adminRunStepSchema)(never).startedAt).toBeNull()
    expect(() => decodeOrThrow(adminRunStepSchema)({ ...timed, durationMs: -1 })).toThrow()
  })

  test('carries the entries the step logged, in call order', () => {
    const logs = [
      { level: 'info', message: 'checking SKU-4471' },
      { level: 'error', message: 'supplier feed unreachable' },
    ] as const
    expect(decodeOrThrow(adminRunStepSchema)({ ...validStep, logs }).logs).toEqual(logs)
  })

  test('requires logs — a silent step says so with an empty array, not an absent key', () => {
    const { logs: _dropped, ...withoutLogs } = validStep
    expect(() => decodeOrThrow(adminRunStepSchema)(withoutLogs)).toThrow()
  })

  test('carries the steps a path ran with their own input, output, error and logs', () => {
    const failing = {
      index: 1,
      name: 'fileMessage',
      status: 'failed',
      input: { table: 'messages', data: { chat_ref: '' } },
      output: null,
      error: 'Failed to create record in messages',
      logs: [],
    }
    const decoded = decodeOrThrow(adminRunStepSchema)({
      ...validStep,
      name: 'routeMessage',
      status: 'failed',
      paths: [{ name: 'known-participant', steps: [{ ...validStep, name: 'findChat' }, failing] }],
    })
    expect(decoded.paths?.[0]?.steps[1]).toMatchObject({
      name: 'fileMessage',
      input: { table: 'messages', data: { chat_ref: '' } },
      error: 'Failed to create record in messages',
    })
  })

  test('carries the steps each loop item ran, and holds them to the same shape', () => {
    const loopStep = {
      ...validStep,
      name: 'fileEachNote',
      iterations: [{ index: 0, steps: [{ ...validStep, name: 'findContact' }] }],
    }
    expect(decodeOrThrow(adminRunStepSchema)(loopStep).iterations?.[0]?.steps[0]?.name).toBe(
      'findContact'
    )
    expect(() =>
      decodeOrThrow(adminRunStepSchema)({
        ...loopStep,
        iterations: [{ index: 0, steps: [{ name: 'findContact' }] }],
      })
    ).toThrow()
  })

  test('rejects a log entry at a level the engine never writes', () => {
    expect(() =>
      decodeOrThrow(adminRunStepSchema)({
        ...validStep,
        logs: [{ level: 'trace', message: 'x' }],
      })
    ).toThrow()
  })

  test('a run detail carries its steps with their positions', () => {
    const decoded = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      steps: [validStep, { ...validStep, index: 1, name: 'sendEmail' }],
      failedStep: null,
    })
    expect(decoded.steps.map((step) => step.index)).toEqual([0, 1])
  })

  test('a failed run names the step it stopped on, and any other run names none', () => {
    const failed = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      status: 'failed',
      steps: [validStep],
      failedStep: { index: 0, number: 1, label: 'Upload to accounting' },
    })
    expect(failed.failedStep).toEqual({ index: 0, number: 1, label: 'Upload to accounting' })
    expect(() =>
      decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
        ...validAdminItem,
        status: 'failed',
        steps: [validStep],
        failedStep: { index: 0, label: 'Upload to accounting' },
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
        ...validAdminItem,
        status: 'failed',
        steps: [validStep],
        failedStep: { index: 0, number: 0, label: 'Upload to accounting' },
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
        ...validAdminItem,
        steps: [validStep],
      })
    ).toThrow()
  })

  test('every run of the list carries the automation label, optional', () => {
    const labelled = decodeOrThrow(automationRunAdminItemSchema)({
      ...validAdminItem,
      automationLabel: 'Sync contacts',
    })
    expect(labelled.automationLabel).toBe('Sync contacts')
    expect(labelled.automationName).toBe('sync-contacts')
    const listed = decodeOrThrow(automationsRunsListResponseSchema)({
      items: [{ ...validAdminItem, automationLabel: 'Sync contacts' }],
      nextCursor: null,
      ...oneRunFacts,
    })
    expect(listed.items[0]?.automationLabel).toBe('Sync contacts')
    expect(decodeOrThrow(automationRunAdminItemSchema)(validAdminItem).automationLabel).toBe(
      undefined
    )
  })

  test('a run detail carries the automation label and each step label, both optional', () => {
    const labelled = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      automationLabel: 'Push quotes to Pennylane',
      steps: [{ ...validStep, label: 'Find due quotes' }],
      failedStep: null,
    })
    expect(labelled.automationLabel).toBe('Push quotes to Pennylane')
    expect(labelled.steps[0]?.label).toBe('Find due quotes')

    const bare = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      steps: [validStep],
      failedStep: null,
    })
    expect(bare.automationLabel).toBeUndefined()
    expect(bare.steps[0]?.label).toBeUndefined()
  })

  test('a failed run detail says whose fault the failure is, and a run that did not fail says nothing', () => {
    const defect = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      status: 'failed',
      steps: [],
      failedStep: null,
      failureKind: 'defect',
    })
    expect(defect.failureKind).toBe('defect')
    const step = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      status: 'failed',
      steps: [validStep],
      failedStep: null,
      failureKind: 'step',
    })
    expect(step.failureKind).toBe('step')
    const succeeded = decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
      ...validAdminItem,
      steps: [validStep],
      failedStep: null,
    })
    expect(succeeded.failureKind).toBeUndefined()
  })

  test('refuses a failure kind outside defect and step', () => {
    expect(() =>
      decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
        ...validAdminItem,
        status: 'failed',
        steps: [],
        failedStep: null,
        failureKind: 'internal',
      })
    ).toThrow()
  })

  test('refuses an empty automation label and an empty step label', () => {
    expect(() =>
      decodeOrThrow(automationsRunsDetailWithStepsResponseSchema)({
        ...validAdminItem,
        automationLabel: '',
        steps: [],
        failedStep: null,
      })
    ).toThrow()
    expect(() => decodeOrThrow(adminRunStepSchema)({ ...validStep, label: '' })).toThrow()
  })
})

describe('automationRunAdminItemSchema — what a run concerned and how far it got', () => {
  test('carries the record a record-triggered run was about, as two flat facts', () => {
    const item = decodeOrThrow(automationRunAdminItemSchema)({
      ...validAdminItem,
      triggerType: 'record',
      triggerName: 'record',
      recordTable: 'orders',
      recordId: '2291',
      stepsRun: 2,
      stepCount: 3,
      stepsLabel: '2 of 3',
    })
    expect(item).toMatchObject({
      recordTable: 'orders',
      recordId: '2291',
      stepsRun: 2,
      stepCount: 3,
      stepsLabel: '2 of 3',
    })
  })

  test('requires both record keys to be present, null when the run concerns no record', () => {
    const { recordTable: _omitted, ...withoutTable } = validAdminItem
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(withoutTable)).toThrow()
  })

  test('refuses an empty table or id', () => {
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({
        ...validAdminItem,
        recordTable: '',
        recordId: '1',
      })
    ).toThrow()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({
        ...validAdminItem,
        recordTable: 'orders',
        recordId: '',
      })
    ).toThrow()
  })

  test('reads stepCount null once the automation is no longer declared, and refuses a negative count', () => {
    expect(
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, stepCount: null }).stepCount
    ).toBeNull()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, stepsRun: -1 })
    ).toThrow()
  })

  test('names the record a run concerns by its title, null exactly when it concerns none', () => {
    const item = decodeOrThrow(automationRunAdminItemSchema)({
      ...validAdminItem,
      triggerType: 'record',
      triggerName: 'record',
      recordTable: 'quotes',
      recordId: '131',
      recordLabel: 'DV-2026-0131',
    })
    expect(item.recordLabel).toBe('DV-2026-0131')
    expect(decodeOrThrow(automationRunAdminItemSchema)(validAdminItem).recordLabel).toBeNull()
    const { recordLabel: _omitted, ...withoutLabel } = validAdminItem
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(withoutLabel)).toThrow()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, recordLabel: '' })
    ).toThrow()
  })

  test('describes what started the run as one reading, beside the trigger name the filter takes', () => {
    const item = decodeOrThrow(automationRunAdminItemSchema)({
      ...validAdminItem,
      triggerName: 'form',
      triggerLabel: 'Formulaire · Quote request',
    })
    expect(item.triggerLabel).toBe('Formulaire · Quote request')
    expect(item.triggerName).toBe('form')
    const { triggerLabel: _omitted, ...withoutLabel } = validAdminItem
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(withoutLabel)).toThrow()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, triggerLabel: '' })
    ).toThrow()
  })

  test('carries durationLabel as the elapsed-time readout, absent while the run has no duration', () => {
    expect(
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, durationLabel: '1,4 s' })
        .durationLabel
    ).toBe('1,4 s')
    expect(
      decodeOrThrow(automationRunAdminItemSchema)(validAdminItem).durationLabel
    ).toBeUndefined()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, durationLabel: '' })
    ).toThrow()
  })

  test('carries stepsLabel as the one reading of how far the run got, in any language, and requires it', () => {
    expect(
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, stepsLabel: '2 sur 3' })
        .stepsLabel
    ).toBe('2 sur 3')
    expect(
      decodeOrThrow(automationRunAdminItemSchema)({
        ...validAdminItem,
        stepCount: null,
        stepsLabel: '2',
      }).stepsLabel
    ).toBe('2')
    const { stepsLabel: _omitted, ...withoutLabel } = validAdminItem
    expect(() => decodeOrThrow(automationRunAdminItemSchema)(withoutLabel)).toThrow()
    expect(() =>
      decodeOrThrow(automationRunAdminItemSchema)({ ...validAdminItem, stepsLabel: '' })
    ).toThrow()
  })
})

describe('automationRunRetryResponseSchema', () => {
  test('answers the new run', () => {
    const body = { runId: 'run-2', status: 'accepted' } as const
    expect(decodeOrThrow(automationRunRetryResponseSchema)(body)).toEqual(body)
  })
})
