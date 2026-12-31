/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import {
  orchestrateRecordDelete,
  removedARow,
  type DeleteMode,
  type DeleteResult,
  type RecordDeleteSteps,
} from './record-delete-orchestration'
import type { StoredRow } from './record-update-orchestration'
import type { InTransactionRuleJudge } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { TriggerRecordEventInput } from '@/application/use-cases/automations/trigger-record-event'
import type { App } from '@/domain/models/app'

const app = {
  name: 'documents-app',
  tables: [{ id: 1, name: 'documents', fields: [] }],
} as unknown as App

const removed: DeleteResult = { success: true, setNullPerformed: false, restrictViolation: false }

interface Recorder {
  readonly calls: string[]
  readonly purged: StoredRow[]
  readonly automations: TriggerRecordEventInput[]
  readonly webhooks: (readonly string[])[]
}

/** Steps that record the order they run in, with a configurable delete outcome. */
const recordingSteps = (
  previous: StoredRow | null,
  outcome: Effect.Effect<DeleteResult, DatabaseError>,
  purgedRow?: StoredRow | null
): { readonly steps: RecordDeleteSteps<DatabaseError, never>; readonly log: Recorder } => {
  const log: Recorder = { calls: [], purged: [], automations: [], webhooks: [] }
  const step = (name: string) => Effect.sync(() => void log.calls.push(name))
  return {
    log,
    steps: {
      authorizeRules: step('rules').pipe(Effect.as(undefined)),
      purgeAttachments: (row) =>
        step('purge-attachments').pipe(
          Effect.tap(() => Effect.sync(() => void log.purged.push(row)))
        ),
      readRow: step('read').pipe(Effect.as(previous)),
      readPurgedRow: step('read-purged').pipe(Effect.as(purgedRow ?? previous)),
      remove: () =>
        step('delete').pipe(
          Effect.andThen(outcome),
          Effect.map((value) => ({ value, changes: [], deliveryIds: ['delivery-1'] }))
        ),
      dispatchAutomations: (input) =>
        step('automations').pipe(
          Effect.tap(() => Effect.sync(() => void log.automations.push(input)))
        ),
      deliverWebhooks: (ids) =>
        step('webhooks').pipe(Effect.tap(() => Effect.sync(() => void log.webhooks.push(ids)))),
    },
  }
}

const run = (mode: DeleteMode, steps: RecordDeleteSteps<DatabaseError, never>) =>
  Effect.runPromise(
    Effect.result(
      orchestrateRecordDelete({ app, tableName: 'documents', mode, userId: 'u1' }, steps)
    )
  )

/** A judge that refuses nothing: what the rules step hands the write. */
const judge: InTransactionRuleJudge = () => undefined

describe('orchestrateRecordDelete', () => {
  test('a soft delete: read, delete, automations, webhooks — in that order', async () => {
    const { steps, log } = recordingSteps({ id: 1, title: 'Bail' }, Effect.succeed(removed))

    await run('soft', steps)

    expect(log.calls).toEqual(['rules', 'read', 'delete', 'automations', 'webhooks'])
  })

  test('a permanent delete takes the same path, and touches no stored file', async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.succeed(removed))

    await run('permanent', steps)

    expect(log.calls).toEqual(['rules', 'read', 'delete', 'automations', 'webhooks'])
  })

  test('a purge deletes as a permanent delete does, then removes the files of the row it read', async () => {
    const previous = { id: 1, contract: 'contract.pdf' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(removed))

    await run('purge', steps)

    expect(log.calls).toEqual([
      'rules',
      'read',
      'read-purged',
      'delete',
      'purge-attachments',
      'automations',
      'webhooks',
    ])
    expect(log.purged).toEqual([previous])
  })

  test('a purge of a row already in the trash removes its files and fires no second delete event', async () => {
    const trashed = { id: 1, contract: 'contract.pdf', deleted_at: '2026-10-01' }
    const { steps, log } = recordingSteps(null, Effect.succeed(removed), trashed)

    await run('purge', steps)

    expect(log.calls).toEqual(['rules', 'read', 'read-purged', 'delete', 'purge-attachments'])
    expect(log.purged).toEqual([trashed])
    expect(log.automations).toEqual([])
  })

  test('a permanent delete of a row already in the trash fires no second delete event', async () => {
    const { steps, log } = recordingSteps(null, Effect.succeed(removed))

    await run('permanent', steps)

    expect(log.calls).toEqual(['rules', 'read', 'delete'])
  })

  test('a purge whose delete fails keeps every stored file', async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.fail(new DatabaseError('refused')))

    const result = await run('purge', steps)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual(['rules', 'read', 'read-purged', 'delete'])
  })

  test('a purge of a missing row removes no file', async () => {
    const { steps, log } = recordingSteps(
      null,
      Effect.succeed({ ...removed, success: false }),
      null
    )

    await run('purge', steps)

    expect(log.calls).toEqual(['rules', 'read', 'read-purged', 'delete'])
  })

  test('the automations are handed the row as it stood, as the caller, then the deliveries go out', async () => {
    const previous = { id: 1, title: 'Bail' }
    const { steps, log } = recordingSteps(previous, Effect.succeed(removed))

    await run('soft', steps)

    expect(log.automations).toEqual([
      {
        app,
        tableName: 'documents',
        event: 'delete',
        record: previous,
        userId: 'u1',
      },
    ])
    expect(log.webhooks).toEqual([['delivery-1']])
  })

  test('a row a restrict link holds in place fires nothing', async () => {
    const held = { success: true, setNullPerformed: false, restrictViolation: true }
    const { steps, log } = recordingSteps({ id: 1 }, Effect.succeed(held))

    const result = await run('soft', steps)

    expect(result._tag === 'Success' ? result.success : undefined).toEqual(held)
    expect(log.calls).toEqual(['rules', 'read', 'delete'])
  })

  test('a missing row fires nothing', async () => {
    const { steps, log } = recordingSteps(null, Effect.succeed({ ...removed, success: false }))

    await run('soft', steps)

    expect(log.calls).toEqual(['rules', 'read', 'delete'])
  })

  test("a delete the business rules refuse removes nothing, not even a purge's files", async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.succeed(removed))
    const ruled = { ...steps, authorizeRules: Effect.fail(new DatabaseError('refused by a rule')) }

    const result = await run('purge', ruled)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual([])
  })

  test('the delete is handed the rules the rules step answered, to judge again inside its transaction', async () => {
    const handed: (InTransactionRuleJudge | undefined)[] = []
    const { steps } = recordingSteps({ id: 1 }, Effect.succeed(removed))
    const ruled: RecordDeleteSteps<DatabaseError, never> = {
      ...steps,
      authorizeRules: Effect.succeed(judge),
      remove: (given) =>
        Effect.sync(() => void handed.push(given)).pipe(Effect.andThen(steps.remove(given))),
    }

    await run('soft', ruled)

    expect(handed).toEqual([judge])
  })

  test('a failed delete fails with its own error and runs no side effect', async () => {
    const { steps, log } = recordingSteps({ id: 1 }, Effect.fail(new DatabaseError('down')))

    const result = await run('permanent', steps)

    expect(result._tag).toBe('Failure')
    expect(log.calls).toEqual(['rules', 'read', 'delete'])
  })
})

describe('removedARow', () => {
  test('is a successful delete no restrict link held', () => {
    expect(removedARow(removed)).toBe(true)
    expect(removedARow({ ...removed, success: false })).toBe(false)
    expect(removedARow({ ...removed, restrictViolation: true })).toBe(false)
  })
})
