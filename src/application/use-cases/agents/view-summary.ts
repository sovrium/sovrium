/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A summary of a view written by an agent, for a page's `openAiSummary`
 * button: the rows the reader may read go to the agent's model as data, with
 * no tool offered, and the call is charged to her allowance and the agent's
 * day. Nothing is stored but one audit entry, `ai.summary.generated`, naming
 * her, the table, the view, the agent and how many rows were read: never a
 * row, never the text.
 */

import { Effect } from 'effect'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { resolveActor } from '@/application/use-cases/admin/resolve-actor'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  summaryRowsBlock,
  viewSummaryChatInput,
  type SummaryAgent,
} from '@/domain/models/app/agents/view-summary-prompt-service'
import { logError } from '@/infrastructure/logging/logger'
import { callModelWithoutTools } from './agent-model-call'
import type { BudgetedAgent } from './agent-turn-charges'

/** One summary: who asks, which rows, which agent. */
export interface ViewSummaryInput {
  /** The agent lending its model, whose daily budget admits and counts the call. */
  readonly agent: SummaryAgent & BudgetedAgent
  readonly actorId: string
  readonly tableName: string
  readonly viewId: string | undefined
  /** How the rows are introduced to the model: the table and the view. */
  readonly source: string
  readonly header: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly question?: string | undefined
  readonly chargeMember?: ((tokens: number) => Effect.Effect<void>) | undefined
}

/** The audit entry of one summary; a missing entry is logged, never a second call. */
const auditSummary = (input: ViewSummaryInput) =>
  resolveActor(input.actorId).pipe(
    Effect.flatMap((actor) =>
      emitAuditEvent({
        action: AUDIT_ACTIONS.AI_SUMMARY_GENERATED,
        actor,
        resourceId: input.tableName,
        resourceName: input.tableName,
        severity: 'info',
        result: 'success',
        metadata: {
          table: input.tableName,
          view: input.viewId ?? null,
          agent: input.agent.name,
          rowsRead: input.rows.length,
          question: input.question !== undefined,
        },
      })
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[ai-summary] the summary could not be audited', cause))
    ),
    // effect-swallow: the summary is already written; a missing audit row is logged, never a second model call.
    Effect.orElseSucceed(() => undefined)
  )

/** Write the summary (or the answer to the question) and audit it; answers the agent's text. */
export const writeViewSummary = Effect.fn('agents.view-summary.write')(function* (
  input: ViewSummaryInput
) {
  const call = viewSummaryChatInput({
    agent: input.agent,
    source: input.source,
    rowsBlock: summaryRowsBlock(input.header, input.rows),
    question: input.question,
  })
  const text = yield* callModelWithoutTools(
    { agent: input.agent, chargeMember: input.chargeMember },
    call
  )
  yield* auditSummary(input)
  return text
})
