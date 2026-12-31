/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * AgentLimitsSchema defines operational limits to prevent runaway agents
 * from exhausting API quotas or overwhelming the system.
 *
 * All fields are optional and fall back to system defaults:
 * - maxActionsPerMinute: 30
 * - maxTokensPerDay: 200,000
 * - maxConcurrentTasks: 5
 *
 * Token usage is tracked per agent per day and resets at midnight UTC.
 */
export const AgentLimitsSchema = Schema.Struct({
  /** Maximum DB/email actions per minute (defaults to 30) */
  maxActionsPerMinute: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: '30',
        description: 'Maximum DB/email actions per minute',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),

  /** Maximum LLM tokens consumed per 24h period (defaults to 200000) */
  maxTokensPerDay: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: '200000',
        description: 'Maximum LLM tokens consumed per 24h period, reset at midnight UTC',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),

  /** Maximum simultaneous task executions (defaults to 5) */
  maxConcurrentTasks: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: '5',
        description: 'Maximum simultaneous task executions',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),

  /**
   * A token allowance for each signed-in member, counted per member over a
   * UTC day or calendar month, persisted across restarts. `roles` gives a
   * role its own allowance. Applies on top of `maxTokensPerDay`.
   */
  perMember: Schema.optional(
    Schema.Struct({
      tokens: Schema.Finite.pipe(
        Schema.annotate({
          description:
            'Tokens each signed-in member may spend with this agent in one period, counted from what the provider reports',
        }),
        Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
      ),
      period: Schema.optional(
        Schema.Literals(['day', 'month']).pipe(
          Schema.annotate({
            defaultNote: 'month',
            description:
              "The period the allowance covers: 'day' (resets at midnight UTC) or 'month' (resets on the first day of the month, UTC)",
          })
        )
      ),
      roles: Schema.optional(
        Schema.Record(
          Schema.String,
          Schema.Finite.pipe(
            Schema.annotate({ description: 'The allowance of the members holding this role' }),
            Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
          )
        ).pipe(
          Schema.annotate({
            description:
              'An allowance per role, replacing `tokens` for the members holding it; a member holding several roles gets the largest',
          })
        )
      ),
    }).pipe(
      Schema.annotate({
        description:
          'A token allowance for each signed-in member, per period, with an allowance per role. A member past it is answered 429 until the period resets; turns no member started do not count. Needs `auth`.',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'AgentLimits',
    title: 'Agent Operational Limits',
    description:
      'Rate limits, token budgets, and concurrency caps for an agent. All fields default to system values when omitted.',
  })
)

/** @public */
export type AgentLimits = Schema.Schema.Type<typeof AgentLimitsSchema>
