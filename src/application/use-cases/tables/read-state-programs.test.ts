/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  ReadStateDatabaseError,
  ReadStateRepository,
  type ReadPosition,
} from '@/application/ports/repositories/tables/read-state-repository'
import {
  markParentReadProgram,
  markRecordUnreadProgram,
  readerRecordStateProgram,
} from './read-state-programs'
import type { UnreadParent } from '@/domain/models/app/tables/read-state-service'

/** One reader's store, in memory, counting every lookup of her positions. */
const store = (initial: readonly ReadPosition[], options: { readonly failing?: boolean } = {}) => {
  const calls = { positionsOf: 0, lookedUp: [] as (readonly string[])[] }
  const state = { positions: [...initial] }
  const layer = Layer.succeed(
    ReadStateRepository,
    ReadStateRepository.of({
      markRead: ({ tableName, recordId }) =>
        Effect.sync(() => {
          state.positions = [
            ...state.positions.filter((p) => p.recordId !== recordId),
            { tableName, recordId, lastReadAt: new Date() },
          ]
        }),
      markUnread: ({ recordId }) =>
        Effect.sync(() => {
          state.positions = state.positions.filter((p) => p.recordId !== recordId)
        }),
      positionsOf: ({ recordIds }) =>
        Effect.suspend(() => {
          calls.positionsOf += 1
          calls.lookedUp = [...calls.lookedUp, recordIds]
          return options.failing === true
            ? Effect.fail(new ReadStateDatabaseError({ cause: 'down' }))
            : Effect.succeed(state.positions.filter((p) => recordIds.includes(p.recordId)))
        }),
      listForUser: () => Effect.succeed(state.positions),
    })
  )
  return { calls, layer }
}

const readAt = (recordId: string): ReadPosition => ({
  tableName: 'applications',
  recordId,
  lastReadAt: new Date('2026-11-16T09:00:00.000Z'),
})

/** A relationship count that answers `perParent` for every parent it is handed. */
const countingChildren = (perParent: number) => {
  const seen = { parents: [] as (readonly UnreadParent[])[] }
  const countChildren = (parents: readonly UnreadParent[]) =>
    Effect.sync(() => {
      seen.parents = [...seen.parents, parents]
      return new Map([
        ['unreadCount', new Map(parents.map((parent) => [parent.id, perParent] as const))],
      ])
    })
  return { seen, countChildren }
}

const noCounts = () => Effect.succeed(new Map<string, ReadonlyMap<string, number>>())

const page = Array.from({ length: 25 }, (_, index) => String(index + 1))

describe('readerRecordStateProgram', () => {
  test('a page of records costs ONE lookup of her positions, never one per row', async () => {
    const { calls, layer } = store([readAt('3'), readAt('7')])
    const state = await Effect.runPromise(
      readerRecordStateProgram({
        ...{ userId: 'u-1', tableName: 'applications', recordIds: page, tracksReading: true },
        countChildren: noCounts,
      }).pipe(Effect.provide(layer))
    )
    expect(calls.positionsOf).toBe(1)
    expect(calls.lookedUp).toEqual([page])
    expect(state.size).toBe(25)
    expect(state.get('3')).toEqual({ unread: false })
    expect(state.get('4')).toEqual({ unread: true })
  })

  test('a table declaring both keys reads her positions once for the counts and unread alike', async () => {
    const { calls, layer } = store([readAt('1')])
    const { seen, countChildren } = countingChildren(2)
    const state = await Effect.runPromise(
      readerRecordStateProgram({
        ...{ userId: 'u-1', tableName: 'channels', recordIds: ['1', '2'], tracksReading: true },
        countChildren,
      }).pipe(Effect.provide(layer))
    )
    expect(calls.positionsOf).toBe(1)
    expect(seen.parents).toEqual([
      [
        { id: '1', since: new Date('2026-11-16T09:00:00.000Z') },
        { id: '2', since: undefined },
      ],
    ])
    expect(state.get('1')).toEqual({ unreadCount: 2, unread: false })
    expect(state.get('2')).toEqual({ unreadCount: 2, unread: true })
  })

  test('a table that does not track reading carries its counts and no unread value', async () => {
    const { layer } = store([])
    const state = await Effect.runPromise(
      readerRecordStateProgram({
        ...{ userId: 'u-1', tableName: 'channels', recordIds: ['1'], tracksReading: false },
        countChildren: countingChildren(0).countChildren,
      }).pipe(Effect.provide(layer))
    )
    expect(state.get('1')).toEqual({ unreadCount: 0 })
  })

  test('positions that cannot be read leave every record unread, never failing the read', async () => {
    const { layer } = store([readAt('1')], { failing: true })
    const state = await Effect.runPromise(
      readerRecordStateProgram({
        ...{ userId: 'u-1', tableName: 'applications', recordIds: ['1'], tracksReading: true },
        countChildren: noCounts,
      }).pipe(Effect.provide(layer))
    )
    expect(state.get('1')).toEqual({ unread: true })
  })
})

/** Her state of record 5, read from `layer`. */
const stateOf = (layer: Layer.Layer<ReadStateRepository>) =>
  readerRecordStateProgram({
    ...{ userId: 'u-1', tableName: 'applications', recordIds: ['5'], tracksReading: true },
    countChildren: noCounts,
  }).pipe(Effect.provide(layer))

describe('marking a record read and unread', () => {
  const target = { userId: 'u-1', tableName: 'applications', recordId: '5' }

  test('marking read then unread moves her state both ways, and each mark can be repeated', async () => {
    const { layer } = store([])
    const run = <A>(effect: Effect.Effect<A, unknown, ReadStateRepository>) =>
      Effect.runPromise(effect.pipe(Effect.provide(layer)))
    await run(markParentReadProgram(target))
    await run(markParentReadProgram(target))
    expect((await Effect.runPromise(stateOf(layer))).get('5')).toEqual({ unread: false })
    await run(markRecordUnreadProgram(target))
    await run(markRecordUnreadProgram(target))
    expect((await Effect.runPromise(stateOf(layer))).get('5')).toEqual({ unread: true })
  })
})
