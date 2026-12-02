/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Records drafted by an agent, for a page's `openAiDrafts` button: the
 * agent's model is asked, with no tool offered, for the drafts, and what it
 * answers is checked value by value as a create checks it. NOTHING is
 * written here: a draft becomes a record only when the person creates it
 * through the table's ordinary create, with her own permissions. The call is
 * charged to her allowance and the agent's day.
 */

import { Effect } from 'effect'
import {
  draftsChatInput,
  type DraftedField,
} from '@/domain/models/app/agents/ai-drafts-prompt-service'
import {
  draftsFromAnswer,
  type DraftField,
} from '@/domain/models/app/tables/ai-draft-values-service'
import { optionValue } from '@/domain/models/app/tables/select-option'
import { callModelWithoutTools } from './agent-model-call'
import type { BudgetedAgent } from './agent-turn-charges'
import type { SummaryAgent } from '@/domain/models/app/agents/view-summary-prompt-service'

/** One request for drafts. */
export interface RecordDraftsInput {
  /** The agent lending its model, whose daily budget admits and counts the call. */
  readonly agent: SummaryAgent & BudgetedAgent
  readonly tableName: string
  readonly fields: readonly DraftField[]
  readonly prompt: string
  readonly count: number
  readonly chargeMember?: ((tokens: number) => Effect.Effect<void>) | undefined
}

/** A field as the model is told about it: its options by value. */
const toldField = (field: DraftField): DraftedField => ({
  name: field.name,
  type: field.type,
  ...(field.options === undefined ? {} : { options: field.options.map(optionValue) }),
})

/** Ask the agent for the drafts; answers those whose values their fields accept. */
export const writeRecordDrafts = Effect.fn('agents.record-drafts.write')(function* (
  input: RecordDraftsInput
) {
  const call = draftsChatInput({
    agent: input.agent,
    tableName: input.tableName,
    fields: input.fields.map(toldField),
    prompt: input.prompt,
    count: input.count,
  })
  const answer = yield* callModelWithoutTools(
    { agent: input.agent, chargeMember: input.chargeMember },
    call
  )
  return draftsFromAnswer(answer, input.fields, input.count)
})
