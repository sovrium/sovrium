/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AutomationRunDatabaseError } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  RecordChangeFeed,
  type RecordWriteAnnouncement,
} from '@/application/ports/services/record-change-feed'
import { WriteGenerations } from '@/application/ports/services/write-context'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { cascadedChildren, entryValues } from './run-write-journal'
import { undoRunWrites, undoSummaryLine } from './undo-run-writes'
import type {
  RunWriteEntry,
  RunWriteJournalMethods,
  RunWriteUndoResult,
} from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { App } from '@/domain/models/app'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const undoing = (input: Parameters<typeof undoRunWrites>[0]) =>
  undoRunWrites(input).pipe(
    Effect.provideService(TableRepository, NO_FILES),
    withinReach(NEUTRAL_REACH)
  )

const APP = {
  name: 'corner-shop',
  tables: [{ id: 2, name: 'stock', fields: [{ id: 1, name: 'reserved', type: 'number' }] }],
} as unknown as App

const entry = (id: string, recordId: string): RunWriteEntry => ({
  id,
  seq: Number(id.slice(1)),
  tableName: 'stock',
  recordId,
  kind: 'update',
  previous: JSON.stringify({ before: { reserved: 0 }, after: { reserved: 6 } }),
})

/** A journal store answering `entries`, undoing each through `undo`. */
const storeOf = (
  entries: readonly RunWriteEntry[],
  undo: (recordId: string) => Effect.Effect<RunWriteUndoResult, AutomationRunDatabaseError>
): RunWriteJournalMethods =>
  ({
    listRunWrites: () => Effect.succeed(entries),
    clearRunWrites: () => Effect.void,
    undoRecordWrite: (input: { readonly recordId: string }) => undo(input.recordId),
  }) as unknown as RunWriteJournalMethods

const undone = (recordId: string): RunWriteUndoResult => ({
  outcome: 'undone',
  changes: [{ tableName: 'stock', event: 'update', recordId, row: { id: recordId, reserved: 0 } }],
})

/** One record restored in `tableName`. */
const restoredIn = (tableName: string, recordId: string): RunWriteUndoResult => ({
  outcome: 'undone',
  changes: [{ tableName, event: 'update', recordId, row: { id: recordId } }],
})

describe('undoRunWrites', () => {
  test('a record the database refuses to change (frozen) is counted among those left', async () => {
    const store = storeOf([entry('e2', '2'), entry('e1', '1')], (recordId) =>
      recordId === '2'
        ? Effect.fail(new AutomationRunDatabaseError({ cause: new Error('awaiting approval') }))
        : Effect.succeed(undone(recordId))
    )
    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(tally).toEqual({ undone: 1, left: [{ tableName: 'stock', recordId: '2' }] })
    expect(undoSummaryLine(tally)).toBe('1 record write undone, 1 left as it was: stock 2')
  })

  test('an undo another transaction stopped is run once more, and only then', async () => {
    const stops = new Map([
      ['3', 1],
      ['2', 2],
      ['1', 0],
    ])
    const tried: string[] = []
    const store = storeOf([entry('e3', '3'), entry('e2', '2'), entry('e1', '1')], (recordId) =>
      Effect.suspend(() => {
        const times = tried.filter((id) => id === recordId).length
        tried.push(recordId)
        return times < (stops.get(recordId) ?? 0)
          ? Effect.fail(
              new AutomationRunDatabaseError({
                cause: Object.assign(new Error('deadlock detected'), { errno: '40P01' }),
              })
            )
          : Effect.succeed(undone(recordId))
      })
    )
    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(tried).toEqual(['3', '3', '2', '2', '1'])
    expect(tally).toEqual({
      undone: 2,
      left: [{ tableName: 'stock', recordId: '2', stopped: true }],
    })
  })

  test('a record whose undo was stopped is named before those someone else changed', () => {
    const others = Array.from({ length: 25 }, (_, index) => ({
      tableName: 'stock',
      recordId: String(index + 1),
    }))
    const line = undoSummaryLine({
      undone: 0,
      left: [...others, { tableName: 'stock', recordId: '99', stopped: true }],
    })
    expect(line).toStartWith(
      '0 record writes undone, 26 left as it was: stock 99 (its undo was stopped twice by another write), stock 1, stock 2,'
    )
    expect(line).toEndWith('stock 19, …')
  })

  test('two undoers of one journal: each write is undone once, and the second counts nothing', async () => {
    // Both read the journal before either took an entry; the store, like the database,
    // hands each entry to the first undo that deletes it and answers `gone` to the other.
    const taken = new Set<string>()
    const store = storeOf([entry('e2', '2'), entry('e1', '1')], (recordId) =>
      Effect.sync((): RunWriteUndoResult =>
        taken.has(recordId)
          ? { outcome: 'gone', changes: [] }
          : (taken.add(recordId), undone(recordId))
      )
    )
    const first = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    const second = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(first).toEqual({ undone: 2, left: [] })
    expect(second).toEqual({ undone: 0, left: [] })
  })

  test('each record changed back is announced to live subscribers', async () => {
    const announced: RecordWriteAnnouncement[] = []
    const store = storeOf([entry('e1', '1')], (recordId) => Effect.succeed(undone(recordId)))
    await Effect.runPromise(
      undoing({ store, runId: 'run-1', app: APP }).pipe(
        Effect.provideService(RecordChangeFeed, {
          announce: (announcement) => Effect.sync(() => announced.push(announcement)),
        })
      )
    )
    expect(announced).toHaveLength(1)
    expect(announced[0]?.appId).toBe('corner-shop')
    expect(announced[0]?.changes.map((change) => change.recordId)).toEqual(['1'])
  })

  test('each restored record moves its table’s generation as it commits, before the announcement', async () => {
    const order: string[] = []
    const bumped: (readonly string[])[] = []
    const store = storeOf(
      [entry('e3', '3'), entry('e2', '2'), entry('e1', '1')],
      // Records 3 and 1 are restored in `stock`, 2 in `orders`.
      (recordId) => Effect.succeed(restoredIn(recordId === '2' ? 'orders' : 'stock', recordId))
    )
    await Effect.runPromise(
      undoing({ store, runId: 'run-1', app: APP }).pipe(
        Effect.provideService(WriteGenerations, {
          bump: (_appId, tables) =>
            Effect.sync(() => {
              order.push('bump')
              bumped.push(tables)
              return new Map(tables.map((table) => [table, 1]))
            }),
          current: () => Effect.succeed(0),
        }),
        Effect.provideService(RecordChangeFeed, {
          announce: () => Effect.sync(() => order.push('announce')),
        })
      )
    )
    // One undo is one commit: its table moves first after it, before anything else.
    expect(order).toEqual(['bump', 'bump', 'bump', 'announce'])
    expect(bumped).toEqual([['stock'], ['orders'], ['stock']])
  })

  test('an undo that left every record as it was moves no generation', async () => {
    const bumped: (readonly string[])[] = []
    const store = storeOf([entry('e1', '1')], () =>
      Effect.succeed<RunWriteUndoResult>({ outcome: 'left', changes: [] })
    )
    await Effect.runPromise(
      undoing({ store, runId: 'run-1', app: APP }).pipe(
        Effect.provideService(WriteGenerations, {
          bump: (_appId, tables) =>
            Effect.sync(() => {
              bumped.push(tables)
              return new Map(tables.map((table) => [table, 1]))
            }),
          current: () => Effect.succeed(0),
        })
      )
    )
    expect(bumped).toEqual([])
  })

  test('an undo run again over what is left counts only the writes it has not done', async () => {
    // The entries a first pass undid went with it: the store lists only the rest.
    const store = storeOf([entry('e1', '1')], (recordId) => Effect.succeed(undone(recordId)))
    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(tally).toEqual({ undone: 1, left: [] })
  })
})

describe('undoRunWrites over a record its own undo stamped again', () => {
  test('compares an older write of the record with the stamp the undone update left', async () => {
    const asked: Array<{ readonly kind: string; readonly after: unknown }> = []
    const entries: readonly RunWriteEntry[] = [
      {
        ...entry('e2', '1'),
        previous: JSON.stringify({
          before: { name: 'Apron', updated_at: 't1' },
          after: { name: 'Apron, fr', updated_at: 't2' },
        }),
      },
      {
        ...entry('e1', '1'),
        kind: 'create',
        previous: JSON.stringify({ before: {}, after: { id: 1, name: 'Apron', updated_at: 't1' } }),
      },
    ]
    const store = {
      listRunWrites: () => Effect.succeed(entries),
      clearRunWrites: () => Effect.void,
      undoRecordWrite: (input: { readonly kind: string; readonly after: unknown }) => {
        asked.push({ kind: input.kind, after: input.after })
        return Effect.succeed(
          input.kind === 'update'
            ? { ...undone('1'), restamped: { updated_at: 't3' } }
            : { outcome: 'undone' as const, changes: [] }
        )
      },
    } as unknown as RunWriteJournalMethods
    const tally = await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(tally).toEqual({ undone: 2, left: [] })
    expect(asked[1]).toEqual({ kind: 'create', after: { id: 1, name: 'Apron', updated_at: 't3' } })
  })
})

describe('undoRunWrites of a translate step', () => {
  test('hands the undo the memory the entry journalled, dropping malformed rows', async () => {
    const asked: unknown[] = []
    const translationMemory = {
      written: [{ fieldName: 'name', language: 'fr' }, { fieldName: 7 }],
      before: [
        {
          ...{ fieldName: 'name', language: 'fr', sourceHash: 's' },
          ...{ settingsHash: 'k', valueHash: 'v' },
        },
        { fieldName: 'name', language: 'de' },
      ],
    }
    const store = {
      listRunWrites: () =>
        Effect.succeed([
          {
            ...entry('e1', '1'),
            previous: JSON.stringify({ before: {}, after: { name: 'x' }, translationMemory }),
          },
        ]),
      clearRunWrites: () => Effect.void,
      undoRecordWrite: (input: { readonly translationMemory?: unknown }) => {
        asked.push(input.translationMemory)
        return Effect.succeed(undone('1'))
      },
    } as unknown as RunWriteJournalMethods
    await Effect.runPromise(undoing({ store, runId: 'run-1', app: APP }))
    expect(asked).toEqual([
      { written: [translationMemory.written[0]], before: [translationMemory.before[0]] },
    ])
  })
})

describe('entryValues', () => {
  test('a deletion keeps only what it stamped, and the stamps it replaced, never the record', () => {
    expect(
      entryValues(
        'delete',
        { id: 1, subject: 'Printer jams', deleted_at: null, updated_at: '2026-11-11T09:00:00Z' },
        {
          id: 1,
          subject: 'Printer jams',
          deleted_at: '2026-11-11T10:00:00.000Z',
          updated_at: '2026-11-11T10:00:00Z',
        }
      )
    ).toEqual({
      before: { deleted_at: null, updated_at: '2026-11-11T09:00:00Z' },
      after: { deleted_at: '2026-11-11T10:00:00.000Z', updated_at: '2026-11-11T10:00:00Z' },
    })
  })

  test('an update keeps the changed columns, before and after', () => {
    expect(entryValues('update', { a: 1, b: 2 }, { a: 1, b: 3 })).toEqual({
      before: { b: 2 },
      after: { b: 3 },
    })
  })

  test('a write that changed nothing keeps no entry, one whose record is gone an empty one', () => {
    expect(entryValues('update', { a: 1 }, { a: 1 })).toBeUndefined()
    const gone = { before: {}, after: {} }
    expect(entryValues('update', { a: 1 }, undefined)).toEqual(gone)
    expect(entryValues('delete', { a: 1 }, undefined)).toEqual(gone)
    expect(entryValues('create', {}, undefined)).toEqual(gone)
  })
})

describe('cascadedChildren', () => {
  test('only the records live before the deletion and in the trash after it', () => {
    const live = [
      { tableName: 'orders', recordId: '1', deletedAt: null },
      { tableName: 'orders', recordId: '2', deletedAt: null },
    ]
    const now = [
      { tableName: 'orders', recordId: '1', deletedAt: '2026-11-11T10:00:00.000Z' },
      { tableName: 'orders', recordId: '2', deletedAt: null },
      { tableName: 'orders', recordId: '3', deletedAt: '2026-01-01T00:00:00.000Z' },
    ]
    expect(cascadedChildren(live, now)).toEqual([
      { tableName: 'orders', recordId: '1', deletedAt: '2026-11-11T10:00:00.000Z' },
    ])
  })
})
