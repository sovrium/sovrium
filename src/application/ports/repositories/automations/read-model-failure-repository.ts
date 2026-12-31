/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

export class ReadModelFailureDatabaseError extends Data.TaggedError(
  'ReadModelFailureDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One failed run of a `code` read model, as the run history keeps it. */
export interface ReadModelFailure {
  /** The read model's name: its runs are listed under it. */
  readonly name: string
  /** Its kind of failure in its hour (`<kind>|<YYYY-MM-DDTHH>`): kept once per read model and organisation. */
  readonly failureKey: string
  readonly startedAt: Date
  readonly completedAt: Date
  readonly durationMs: number
  readonly error: string
  /** The signed-in reader whose read failed; absent for a visitor. */
  readonly readerId?: string
  /** The customer organisation it was read for: its records are in the words kept. */
  readonly organizationId?: string
}

/**
 * Where a `code` read model's failed runs are kept: the first failure of a
 * kind in an hour in full, each repeat added to its `occurrences`.
 */
export class ReadModelFailureRepository extends Context.Service<
  ReadModelFailureRepository,
  {
    /**
     * Keep `failure`, or count it into the run its kind already kept this
     * hour, for the same organisation. The read model's registry row is made at most once and the kept
     * run is one per kind, hour and organisation, under the database's uniqueness, whatever
     * the concurrency.
     */
    readonly keep: (failure: ReadModelFailure) => Effect.Effect<void, ReadModelFailureDatabaseError>
  }
>()('ReadModelFailureRepository') {}
