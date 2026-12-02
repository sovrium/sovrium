/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The model round-trip of a structured agent action (`POST /api/agents/:name/execute`).
 *
 * The execute route runs an action its caller named — not a model turn — but
 * still makes one model call carrying the agent's prompt, so the action is
 * admitted by the agent's daily token budget, charged to it and observed like
 * any other agent call. It goes through the `AiService` port, and therefore through the
 * provider precedence resolver: Ollama on its native endpoint, a cloud
 * provider on its own. A failed call costs nothing and fails nothing — the
 * route still owes its caller a decision.
 */

import { Effect } from 'effect'
import { callModelWithoutTools } from '@/application/use-cases/agents/agent-model-call'
import { buildAgentSystemPrompt } from '@/domain/models/app/agents/agent-turn-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AgentCallRefused } from '@/application/ports/services/ai-service'
import type { Agent } from '@/domain/models/app/agents/agent'

/**
 * One model call for `action`, as the agent, admitted by the agent's day and
 * charged to it once (`callModelWithoutTools`). A member who started the
 * action by hand is charged what the call cost (`chargeMember`,
 * `limits.perMember`).
 *
 * @returns the refusal when the agent's day refused the call before the model
 *   was asked; `undefined` once the call ran, or failed at its provider.
 */
export const callAgentAi = (
  agent: Agent,
  action: string,
  chargeMember?: ((tokens: number) => Effect.Effect<void>) | undefined
) =>
  callModelWithoutTools(
    { agent, chargeMember },
    {
      messages: [
        { role: 'system', content: buildAgentSystemPrompt(agent) },
        { role: 'user', content: `Perform action ${action}.` },
      ],
      ...(agent.temperature !== undefined && { temperature: agent.temperature }),
      ...(agent.maxTokens !== undefined && { maxTokens: agent.maxTokens }),
    }
  ).pipe(
    Effect.as(undefined),
    Effect.catchTag('AgentCallRefused', (refused): Effect.Effect<AgentCallRefused> =>
      Effect.succeed(refused)
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[agents] execute model call failed', cause, { agent: agent.name })
      })
    ),
    // effect-swallow: the call is charged and observed when it succeeds; a provider failure must not fail the action the route still decides.
    Effect.catchCause(() => Effect.undefined)
  )
