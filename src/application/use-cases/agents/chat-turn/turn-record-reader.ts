/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record reader a chat turn's own lookups run on. A step's requirements
 * do not hold the dynamic-record store, so the one the turn started on is
 * pinned once and handed to every lookup the turn makes.
 */

import { Effect } from 'effect'
import { DynamicRecordRepository } from '@/application/ports/repositories/tables/dynamic-record-repository'

/** Run a lookup on the record store the turn started on. */
export type TurnRecordReader = <A, E, R>(
  lookup: Effect.Effect<A, E, R>
) => Effect.Effect<A, E, Exclude<R, DynamicRecordRepository>>

/** The {@link TurnRecordReader} of the turn starting now, on the store its request holds. */
export const pinTurnRecordReader = Effect.fn('agents.pin-turn-record-reader')(function* () {
  const records = yield* DynamicRecordRepository
  const onTurnRecords: TurnRecordReader = (lookup) =>
    lookup.pipe(Effect.provideService(DynamicRecordRepository, records))
  return onTurnRecords
})
