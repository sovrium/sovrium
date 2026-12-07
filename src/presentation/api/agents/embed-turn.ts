/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One turn of a visitor with an agent embedded on another website
 * (`agents[].embed`), on the agent runtime.
 *
 * The visitor is nobody, and the agent acts as her, as in every chat: the turn
 * reads as a caller signed in to nothing (`signedOutReader()`), so its tools
 * read only the tables, the fields and the rows the records API serves a
 * request with no session, and its record actions run with an anonymous
 * caller's grants. Its knowledge passes the same read gate.
 *
 * The turn keeps nothing: the earlier turns come from the widget, the answer
 * goes back to it, and no conversation, fact, citation, activity row or feed
 * entry is stored. Each model
 * call is admitted by the agent's daily budget and charged to it by the
 * runtime's meter; a call it refuses fails the turn with `AgentCallRefused`.
 *
 * Held to the read actions again here, whatever the config said: the model is
 * offered only the read actions and the table lookups, and a call to anything
 * else is answered as a refusal, never run.
 */

import { Effect } from 'effect'
import { AiActivityLogRepository } from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { AgentApprovalStore } from '@/application/ports/services/agent-approval-store'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { runAgentTurnToEnd, type AgentTurnSpec } from '@/application/use-cases/agents/agent-runtime'
import { gatherTurnKnowledge } from '@/application/use-cases/agents/chat-turn/turn-knowledge'
import {
  EMBED_HISTORY_MAX_CHARACTERS,
  latestTurnsWithin,
} from '@/domain/models/app/agents/embed-history-service'
import { EMBED_READ_ACTIONS } from '@/domain/models/app/agents/embed-validation'
import { knowledgePromptSection } from '@/domain/models/app/agents/knowledge-citation-service'
import { resolveAgentTurnBinding } from './agent-chat'
import { chatTurnSpec } from './chat-agent-turn'
import { keepReadableHits } from './chat-knowledge-citations'
import { signedOutReader } from './chat-read-scope'
import { withChatTurnReads } from './chat-reader-rows'
import { toToolCallTables } from './chat-tool-calling'
import type { ChatTurnInput } from './chat-turn-completion'
import type { ChatMessage } from '@/application/ports/services/ai-service'
import type { StepRequirements } from '@/application/use-cases/automations/run/types'
import type { EmbedChatRequest } from '@/domain/models/api/agents/agents'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

/** The table lookups a chat turn offers (`query_<table>`, `count_<table>`): reads. */
const TABLE_LOOKUP = /^(?:query|count)_/

/** Is `name` a tool an embedded agent's turn may call? */
const isEmbedTool = (name: string): boolean =>
  EMBED_READ_ACTIONS.includes(name) || TABLE_LOOKUP.test(name)

/**
 * The turn held to its read tools: only they are offered, and a call to any
 * other is refused without running.
 */
const readOnly = (spec: AgentTurnSpec<StepRequirements>): AgentTurnSpec<StepRequirements> => {
  const { runOther } = spec.tools
  return {
    ...spec,
    toolDefinitions: spec.toolDefinitions.filter((tool) => isEmbedTool(tool.function.name)),
    tools: {
      ...spec.tools,
      runAction: (action, props) =>
        EMBED_READ_ACTIONS.includes(action)
          ? spec.tools.runAction(action, props)
          : Effect.succeed({ ok: false, error: `the action "${action}" is not available` }),
      runOther: (call) =>
        runOther !== undefined && TABLE_LOOKUP.test(call.name)
          ? runOther(call)
          : Effect.succeed({ content: `Error: unknown tool "${call.name}".`, denied: true }),
    },
  }
}

/**
 * The widget's earlier turns as the model reads them: the visitor's, then the
 * agent's, the latest ones that fit {@link EMBED_HISTORY_MAX_CHARACTERS}
 * together, the earliest left out.
 */
const historyMessages = (history: EmbedChatRequest['history']): ReadonlyArray<ChatMessage> =>
  latestTurnsWithin(history ?? [], EMBED_HISTORY_MAX_CHARACTERS).map((turn) => ({
    role: turn.role === 'visitor' ? 'user' : 'assistant',
    content: turn.text,
  }))

/** An activity log that keeps nothing: an embed turn writes no row, for the agent or the visitor. */
const unlogged = AiActivityLogRepository.of({ append: () => Effect.void })

/**
 * Run `program` keeping nothing of the turn: no activity row and no entry of
 * the agent's activity feed. What the turn spends still reaches the agent's day.
 */
const withoutActivity = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.flatMap(AgentApprovalStore, (store) =>
    program.pipe(
      Effect.provideService(AiActivityLogRepository, unlogged),
      Effect.provideService(AgentApprovalStore, { ...store, recordAction: () => Effect.void })
    )
  )

/**
 * Run one visitor turn with the embedded `agent` and answer its reply. Fails
 * with the provider's `AiError` when the model could not answer.
 */
export const runEmbedTurn = (app: App, agent: Agent, request: EmbedChatRequest) =>
  withoutActivity(
    withChatTurnReads(
      Effect.gen(function* () {
        const reader = signedOutReader()
        const binding = resolveAgentTurnBinding(
          app,
          agent,
          { tables: yield* toToolCallTables(app, reader), userRole: '' },
          yield* ProcessEnv
        )
        const passages = yield* gatherTurnKnowledge({
          app,
          agent: binding,
          question: request.message,
          keepReadable: (readApp, hits) => keepReadableHits(readApp, reader, hits),
        })
        const systemPrompt =
          passages.length === 0
            ? binding.systemPrompt
            : `${binding.systemPrompt}\n\n${knowledgePromptSection(passages)}`
        const input: ChatTurnInput = {
          systemPrompt,
          message: request.message,
          sessionId: crypto.randomUUID(),
          actorName: 'anonymous',
          userRole: '',
          effectiveRoles: [''],
          reader,
          app,
          agent: binding,
        }
        const spec = yield* chatTurnSpec(input, {
          history: historyMessages(request.history),
          stream: false,
        })
        const result = yield* runAgentTurnToEnd(readOnly(spec))
        // A later call the agent's day refused ends the turn as a first one would.
        if (result.refused !== undefined) return yield* result.refused
        return result.reply
      })
    )
  ).pipe(Effect.withSpan('agents.embed.turn', { attributes: { 'agent.name': agent.name } }))
