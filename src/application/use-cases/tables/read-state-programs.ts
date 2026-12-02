/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  ReadStateRepository,
  type ReadPosition,
  type ReadStateDatabaseError,
} from '@/application/ports/repositories/tables/read-state-repository'
import {
  readerStateByRecord,
  type ReaderRecordState,
  type UnreadParent,
} from '@/domain/models/app/tables/read-state-service'
import { logError } from '@/infrastructure/logging/logger'

/**
 * Move the reader's position on one record to now: the record reads as read
 * to her and, on the parent of a `readState` relationship, every child created
 * before this moment is read and every child created after it is unread.
 */
export const markParentReadProgram = (input: {
  readonly userId: string
  readonly tableName: string
  readonly recordId: string
}): Effect.Effect<void, ReadStateDatabaseError, ReadStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ReadStateRepository
    yield* repo.markRead({ ...input, at: new Date() })
  }).pipe(Effect.withSpan('tables.mark-parent-read'))

/**
 * Remove the reader's position on one record: it reads as unread to her and,
 * on the parent of a `readState` relationship, every child counts as unread.
 */
export const markRecordUnreadProgram = (input: {
  readonly userId: string
  readonly tableName: string
  readonly recordId: string
}): Effect.Effect<void, ReadStateDatabaseError, ReadStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ReadStateRepository
    yield* repo.markUnread(input)
  }).pipe(Effect.withSpan('tables.mark-record-unread'))

/**
 * The reader's positions on the given records, by record id. A record she
 * never read is absent: it is unread to her, and so are all its children.
 */
export const readPositionsProgram = (input: {
  readonly userId: string
  readonly tableName: string
  readonly recordIds: readonly string[]
}): Effect.Effect<ReadonlyMap<string, Date>, ReadStateDatabaseError, ReadStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ReadStateRepository
    const positions = yield* repo.positionsOf(input)
    return new Map(positions.map((position) => [position.recordId, position.lastReadAt]))
  }).pipe(Effect.withSpan('tables.read-positions'))

/**
 * The reader's state of a page of records, by record id: her positions read
 * ONCE for the whole page, then each relationship's unread count
 * (`countChildren`, one grouped count per relationship) and, on a table that
 * tracks reading, whether she has read the record.
 */
export const readerRecordStateProgram = <E, R>(input: {
  readonly userId: string
  readonly tableName: string
  readonly recordIds: readonly string[]
  readonly tracksReading: boolean
  /** Each count's unread children, by count name then parent id, for the given parents. */
  readonly countChildren: (
    parents: readonly UnreadParent[]
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyMap<string, number>>, E, R>
}): Effect.Effect<ReadonlyMap<string, ReaderRecordState>, E, R | ReadStateRepository> =>
  Effect.gen(function* () {
    const { userId, tableName, recordIds, tracksReading } = input
    const positions = yield* readPositionsProgram({ userId, tableName, recordIds }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[read-state] positions unreadable; reading from none', cause))
      ),
      // effect-swallow: without her positions every record and every readable child reads as unread, never a hidden one.
      Effect.orElseSucceed(() => new Map<string, Date>())
    )
    const counts = yield* input.countChildren(
      recordIds.map((id) => ({ id, since: positions.get(id) }))
    )
    return readerStateByRecord({ recordIds, positions, counts, tracksReading })
  }).pipe(Effect.withSpan('tables.reader-record-state'))

/** Every read position of one person, for her account export. */
export const listReadPositionsProgram = (
  userId: string
): Effect.Effect<readonly ReadPosition[], ReadStateDatabaseError, ReadStateRepository> =>
  Effect.gen(function* () {
    const repo = yield* ReadStateRepository
    return yield* repo.listForUser(userId)
  }).pipe(Effect.withSpan('tables.list-read-positions'))
