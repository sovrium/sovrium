/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { DatabaseError } from '@/domain/errors'
import { orchestrateBulkWrite, rowEventOf, type RowEvent } from './record-bulk-write-order'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { OutboxedWrite } from '@/application/ports/services/record-webhook-dispatcher'
import type { App } from '@/domain/models/app'

const app = {
  name: 'documents-app',
  tables: [
    { id: 1, name: 'documents', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
} as unknown as App

const inserted = (id: number, title: string): CommittedRowChange => ({
  tableName: 'documents',
  event: 'insert',
  recordId: String(id),
  row: { id, title },
})

/** A recorder of the order steps run in, and of what each was handed. */
const recorder = () => {
  const calls: string[] = []
  const events: RowEvent[] = []
  const delivered: (readonly string[])[] = []
  const step = (name: string) => Effect.sync(() => void calls.push(name))
  return { calls, events, delivered, step }
}

const written = (
  changes: readonly CommittedRowChange[],
  deliveryIds: readonly string[]
): Effect.Effect<OutboxedWrite<{ readonly created: number }>> =>
  Effect.succeed({ value: { created: changes.length }, changes, deliveryIds })

const input = (fireEvents = true) => ({
  app,
  tableName: 'documents',
  userId: 'u1',
  kind: 'write' as const,
  fireEvents,
})

describe('orchestrateBulkWrite', () => {
  test('write, follow-up, row events, deliveries, report — in that order', async () => {
    const { calls, step } = recorder()

    await Effect.runPromise(
      orchestrateBulkWrite(input(), {
        write: step('write').pipe(Effect.andThen(written([inserted(1, 'a')], ['d1']))),
        afterWrite: step('after-write'),
        dispatchRowEvents: () => step('events'),
        deliverWebhooks: () => step('deliveries'),
        report: () => step('report'),
      })
    )

    expect(calls).toEqual(['write', 'after-write', 'events', 'deliveries', 'report'])
  })

  test('one record event per committed row of the written table, never a batch envelope', async () => {
    const { events, delivered } = recorder()
    const cascaded: CommittedRowChange = { ...inserted(9, 'child'), tableName: 'attachments' }

    await Effect.runPromise(
      orchestrateBulkWrite(input(), {
        write: written([inserted(1, 'a'), inserted(2, 'b'), cascaded], ['d1', 'd2']),
        dispatchRowEvents: (rowEvents) => Effect.sync(() => void events.push(...rowEvents)),
        deliverWebhooks: (ids) => Effect.sync(() => void delivered.push(ids)),
        report: () => Effect.void,
      })
    )

    expect(events.map((event) => [event.event, event.record['id']])).toEqual([
      ['create', '1'],
      ['create', '2'],
    ])
    expect(delivered).toEqual([['d1', 'd2']])
  })

  test('a silenced road dispatches no event', async () => {
    const { calls, step } = recorder()

    await Effect.runPromise(
      orchestrateBulkWrite(input(false), {
        write: written([inserted(1, 'a')], []),
        dispatchRowEvents: () => step('events'),
        deliverWebhooks: () => step('deliveries'),
        report: () => step('report'),
      })
    )

    expect(calls).toEqual(['deliveries', 'report'])
  })

  test('a failed write is reported, kept as the write error, and fires nothing', async () => {
    const { calls, step } = recorder()
    const down = new DatabaseError('down')

    const result = await Effect.runPromise(
      Effect.result(
        orchestrateBulkWrite(input(), {
          write: step('write').pipe(Effect.andThen(Effect.fail(down))),
          reportFailure: () => step('report-failure'),
          dispatchRowEvents: () => step('events'),
          deliverWebhooks: () => step('deliveries'),
          report: () => step('report'),
        })
      )
    )

    expect(calls).toEqual(['write', 'report-failure'])
    expect(result._tag === 'Failure' ? result.failure : undefined).toBe(down)
  })
})

describe('rowEventOf', () => {
  const scope = { app, tableName: 'documents', userId: 'u1' }

  test('an update carries the row as written and as it stood', () => {
    const event = rowEventOf(
      scope,
      {
        tableName: 'documents',
        event: 'update',
        recordId: '1',
        row: { id: 1, title: 'after' },
        previous: { id: 1, title: 'before' },
      },
      'write'
    )
    expect(event.event).toBe('update')
    expect(event.record['title']).toBe('after')
    expect(event.previousRecord).toEqual({ id: 1, title: 'before' })
  })

  test('a delete carries the row as it stood', () => {
    const event = rowEventOf(
      scope,
      { tableName: 'documents', event: 'delete', recordId: '1', previous: { id: 1, title: 'x' } },
      'write'
    )
    expect(event).toMatchObject({ event: 'delete', record: { id: 1, title: 'x' } })
  })

  test('every row event names the person who made the write, and none names a guest', () => {
    const change = inserted(1, 'Brief')
    const requester = { id: 'u1', role: 'member' }
    expect(rowEventOf({ ...scope, requester }, change, 'write').requester).toEqual(requester)
    expect(rowEventOf(scope, change, 'write')).not.toHaveProperty('requester')
  })

  test('a row a restore brought back is a restore, never a create', () => {
    expect(rowEventOf(scope, inserted(1, 'back'), 'restore').event).toBe('restore')
    expect(rowEventOf(scope, inserted(1, 'new'), 'write').event).toBe('create')
  })
})

describe('rowEventOf: rich text as a read serves it', () => {
  const notesApp = {
    name: 'notes-app',
    tables: [{ id: 1, name: 'notes', fields: [{ id: 1, name: 'body', type: 'rich-text' }] }],
  } as unknown as App
  const scope = { app: notesApp, tableName: 'notes', userId: 'u1' }
  const dirty = '<p>kept</p><script>steal()</script>'

  test('an update hands an automation and a webhook the previous rich text cleaned', () => {
    const event = rowEventOf(
      scope,
      {
        tableName: 'notes',
        event: 'update',
        recordId: '1',
        row: { id: 1, body: '<p>new</p>' },
        previous: { id: 1, body: dirty },
      },
      'write'
    )
    expect(event.previousRecord?.['body']).toBe('<p>kept</p>')
    expect(event.record['body']).toBe('<p>new</p>')
  })

  test('a delete hands the row as it stood, its rich text cleaned', () => {
    const event = rowEventOf(
      scope,
      { tableName: 'notes', event: 'delete', recordId: '1', previous: { id: 1, body: dirty } },
      'write'
    )
    expect(event.record['body']).toBe('<p>kept</p>')
  })
})
