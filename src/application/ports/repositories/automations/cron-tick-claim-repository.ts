/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cron Tick Claim Repository Port.
 *
 * Every server on one PostgreSQL database arms the same cron entries and wakes
 * on the same tick. A scheduled run starts only on the server whose claim of
 * that tick lands first; the others are told the tick is taken and let it pass.
 * SQLite runs one process, so every claim there is granted without a statement.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** Database error for a cron tick claim. */
export class CronTickClaimDatabaseError extends Data.TaggedError('CronTickClaimDatabaseError')<{
  readonly cause: unknown
}> {}

/** One scheduled tick of one cron entry of an automation. */
export interface CronTick {
  readonly automationName: string
  /** The cron entry's name (its trigger entry name). */
  readonly entry: string
  /** The instant the schedule named, never the instant a server woke. */
  readonly tickAt: Date
}

export class CronTickClaimRepository extends Context.Service<
  CronTickClaimRepository,
  {
    /** `true` when this server is the first to claim the tick, `false` when another has it. */
    readonly claim: (tick: CronTick) => Effect.Effect<boolean, CronTickClaimDatabaseError>
  }
>()('CronTickClaimRepository') {}
