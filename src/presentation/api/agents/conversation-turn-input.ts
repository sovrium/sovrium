/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The chat turn a stored conversation continues: an edited question, or a
 * regenerated answer.
 *
 * It is built the way `POST /api/ai/chat` builds a turn, from the agent the
 * conversation was held with:
 *
 *  - a DECLARED agent acts under the scope every agent-bound chat turn takes
 *    (`resolveDeclaredAgentTurnScope`): its declared role, capped by the
 *    caller's own reach, and only while she may still trigger it — an agent she
 *    may no longer trigger is answered as one that does not exist;
 *  - a generic conversation reads as the caller, with the per-request context
 *    prompt rebuilt for her current role.
 */

import { Effect } from 'effect'
import { resolveDeclaredAgentTurnScope } from './agent-turn-scope'
import { buildChatContextPrompt } from './chat-context-prompt'
import { resolveUserPrincipal } from './chat-read-scope'
import type { ChatTurnInput } from './chat-turn-completion'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The turn for `question` in the caller's conversation, or `undefined` when
 * the conversation's agent is no longer declared or she may no longer trigger it.
 */
export const resolveConversationTurnInput = (
  c: Context,
  app: App,
  request: {
    readonly userId: string
    readonly sessionId: string
    readonly question: string
    readonly agentName: string | null
  }
) =>
  Effect.gen(function* () {
    const turn = {
      message: request.question,
      sessionId: request.sessionId,
      actorName: request.userId,
      app,
    }
    if (request.agentName === null) {
      const { userRole, effectiveRoles, reader } = yield* resolveUserPrincipal(c, app)
      const systemPrompt = yield* buildChatContextPrompt(app, { userRole, reader }, undefined)
      const generic: ChatTurnInput = { ...turn, systemPrompt, userRole, effectiveRoles, reader }
      return generic
    }
    const scope = yield* resolveDeclaredAgentTurnScope(c, app, request.agentName)
    if (scope === undefined) return undefined
    const bound: ChatTurnInput = {
      ...turn,
      systemPrompt: scope.binding.systemPrompt,
      userRole: scope.userRole,
      effectiveRoles: scope.effectiveRoles,
      reader: scope.reader,
      agent: scope.binding,
    }
    return bound
  })
