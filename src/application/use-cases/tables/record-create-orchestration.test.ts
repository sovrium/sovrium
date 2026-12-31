/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ValidationError } from '@/domain/errors'
import {
  mergeCreateAiBaseline,
  orchestrateRecordCreate,
  recordWriteRequester,
  type CreatedRecord,
  type RecordCreateSteps,
} from './record-create-orchestration'
import type { StoredRow } from './record-update-orchestration'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'
import type { App } from '@/domain/models/app'

const app = {
  name: 'documents-app',
  tables: [
    { id: 1, name: 'documents', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
} as unknown as App

const created = (fields: StoredRow): CreatedRecord =>
  ({
    ...fields,
    id: '7',
    fields,
    createdAt: '2026-10-07T08:00:00.000Z',
    updatedAt: '2026-10-07T08:00:00.000Z',
  }) as unknown as CreatedRecord

interface Recorder {
  readonly calls: string[]
  readonly writes: StoredRow[]
  readonly automations: TriggerRecordEventInput[]
  readonly webhooks: (readonly string[])[]
}

/** Steps that record the order they run in, with a configurable write outcome. */
const recordingSteps = (
  outcome: Effect.Effect<CreatedRecord, ValidationError>
): { readonly steps: RecordCreateSteps<ValidationError, never>; readonly log: Recorder } => {
  const log: Recorder = { calls: [], writes: [], automations: [], webhooks: [] }
  const step = (name: string) => Effect.sync(() => void log.calls.push(name))
  return {
    log,
    steps: {
      authorizeRules: () => step('rules'),
      write: (fields) =>
        step('write').pipe(
          Effect.tap(() => Effect.sync(() => void log.writes.push(fields))),
          Effect.andThen(outcome),
          Effect.map((value) => ({ value, changes: [], deliveryIds: ['delivery-1'] }))
        ),
      dispatchAutomations: (input) =>
        step('automations').pipe(
          Effect.tap(() => Effect.sync(() => void log.automations.push(input)))
        ),
      deliverWebhooks: (ids) =>
        step('webhooks').pipe(Effect.tap(() => Effect.sync(() => void log.webhooks.push(ids)))),
      signalAiCompute: () => step('ai-compute'),
    },
  }
}

const run = (fields: StoredRow, steps: RecordCreateSteps<ValidationError, never>) =>
  Effect.runPromise(
    Effect.result(
      orchestrateRecordCreate(
        { app, tableName: 'documents', fields, isSqlite: false, userId: 'u1' },
        steps
      )
    )
  )

describe('orchestrateRecordCreate', () => {
  test('write, automations, webhooks, AI — in that order', async () => {
    const { steps, log } = recordingSteps(Effect.succeed(created({ title: 'Bail' })))

    await run({ title: 'Bail' }, steps)

    expect(log.calls).toEqual(['rules', 'write', 'automations', 'webhooks', 'ai-compute'])
  })

  test('the automations see the row as stored, system columns included, and the deliveries the write recorded go out', async () => {
    const { steps, log } = recordingSteps(Effect.succeed(created({ title: 'Bail' })))

    await run({ title: 'Bail' }, steps)

    expect(log.automations).toEqual([
      {
        app,
        tableName: 'documents',
        event: 'create',
        record: {
          id: '7',
          title: 'Bail',
          created_at: '2026-10-07T08:00:00.000Z',
          updated_at: '2026-10-07T08:00:00.000Z',
        },
        userId: 'u1',
      },
    ])
    expect(log.webhooks).toEqual([['delivery-1']])
  })

  test('a failed write fails with its own error and runs no side effect', async () => {
    const { steps, log } = recordingSteps(Effect.fail(new ValidationError('refused', [])))

    const result = await run({ title: 'Bail' }, steps)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual(['rules', 'write'])
  })

  test('a create the business rules refuse fails before the write and runs no side effect', async () => {
    const { steps, log } = recordingSteps(Effect.succeed(created({ title: 'Bail' })))
    const ruled = {
      ...steps,
      authorizeRules: () => Effect.fail(new ValidationError('refused by a rule', [])),
    }

    const result = await run({ title: 'Bail' }, ruled)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual([])
  })

  test('the write carries the fields as asked off SQLite', async () => {
    const { steps, log } = recordingSteps(Effect.succeed(created({ title: 'Bail' })))

    await run({ title: 'Bail' }, steps)

    expect(log.writes).toEqual([{ title: 'Bail' }])
  })

  test('values no column stores reach the automations beneath the row as stored', async () => {
    const { steps, log } = recordingSteps(Effect.succeed(created({ title: 'Bail' })))

    await Effect.runPromise(
      orchestrateRecordCreate(
        {
          ...{ app, tableName: 'documents', fields: { title: 'Bail' }, isSqlite: false },
          ...{ userId: 'u1', triggerValues: { title: 'posted', note: 'kept' } },
        },
        steps
      )
    )

    expect(log.automations[0]?.record).toMatchObject({ title: 'Bail', note: 'kept' })
  })
})

describe('mergeCreateAiBaseline', () => {
  test('is a no-op off SQLite', () => {
    const fields = { title: 'x' }
    expect(mergeCreateAiBaseline({ app, tableName: 'documents' }, fields, false)).toBe(fields)
  })

  test('is a no-op for a table the app does not declare', () => {
    const fields = { title: 'x' }
    expect(mergeCreateAiBaseline({ app, tableName: 'missing' }, fields, true)).toBe(fields)
  })
})

describe('recordWriteRequester', () => {
  test('names the person and her role', () => {
    expect(recordWriteRequester('u1', 'member')).toEqual({ id: 'u1', role: 'member' })
  })

  test('names no one for a guest, the system, or a write with no caller role', () => {
    expect(recordWriteRequester('guest', 'viewer')).toBeUndefined()
    expect(recordWriteRequester('system', 'admin')).toBeUndefined()
    expect(recordWriteRequester('u1', undefined)).toBeUndefined()
  })
})
