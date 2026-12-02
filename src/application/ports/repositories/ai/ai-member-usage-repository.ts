/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** A read or a write of `system.ai_member_usage` failed. */
export class AiMemberUsageDatabaseError extends Data.TaggedError('AiMemberUsageDatabaseError')<{
  readonly cause: unknown
}> {}

/** One member's spending with one agent in one allowance period. */
export interface AiMemberUsageKey {
  readonly agent: string
  readonly userId: string
  /** The first instant of the period (UTC). */
  readonly periodStart: Date
}

/**
 * AI Member Usage Repository Port.
 *
 * What each signed-in member spent with an agent in one period of its
 * allowance for each member (`limits.perMember`), kept in
 * `system.ai_member_usage` so a restart and every in-process server read the
 * same figure. Nothing is counted in memory.
 */
export class AiMemberUsageRepository extends Context.Service<
  AiMemberUsageRepository,
  {
    /** The tokens spent in the period; 0 when nothing was. */
    readonly spent: (key: AiMemberUsageKey) => Effect.Effect<number, AiMemberUsageDatabaseError>
    /**
     * Add `tokens` to the period's figure in ONE statement (an insert that adds
     * to the row already there), so two turns ending together never lose one.
     */
    readonly add: (
      key: AiMemberUsageKey & { readonly tokens: number }
    ) => Effect.Effect<void, AiMemberUsageDatabaseError>
  }
>()('AiMemberUsageRepository') {}
