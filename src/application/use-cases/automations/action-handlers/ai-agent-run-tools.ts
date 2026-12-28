/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** An agent and its tools, as the automation run its step belongs to drives them. */

import { Effect } from 'effect'
import { agentActionKey } from '@/domain/models/app/agents/agent-turn-service'
import {
  agentHeldOnMailRun,
  isHeldOnMailRun,
} from '@/domain/models/app/agents/mail-run-hold-service'
import { passwordsOfCall } from '../run/account-passwords'
import type { ActionRunContext, AutomationContext } from './shared'
import type { ChatToolCall } from '@/application/ports/services/ai-service'
import type {
  AgentActionResult,
  AgentActionRunner,
} from '@/application/use-cases/agents/agent-tool-call'
import type { Agent } from '@/domain/models/app/agents/agent'

/**
 * The agent's actions run inside the automation run, through the engine's
 * native-action dispatcher, so a record the agent writes starts its table's
 * record automations under the run's depth limit and its reads are recorded
 * against this step. Outside a run (a unit test) nothing can run an action.
 */
const runActionInRun =
  (runContext: ActionRunContext | undefined): AgentActionRunner<never> =>
  (action, props) => {
    const invoke = runContext?.invokeNativeAction
    if (invoke === undefined) {
      return Effect.succeed({ ok: false, error: 'no automation run to dispatch the action in' })
    }
    const { type, operator } = agentActionKey(action)
    return Effect.tryPromise({
      try: () => invoke(type, operator, props),
      catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
    }).pipe(
      Effect.map((output): AgentActionResult => ({
        ok: true,
        output:
          typeof output === 'object' && output !== null
            ? (output as Readonly<Record<string, unknown>>)
            : { result: output },
      })),
      Effect.catch((error) => Effect.succeed<AgentActionResult>({ ok: false, error }))
    )
  }

/**
 * Notes the password a held call opens an account with in the run's ledger: a call an
 * agent holds counts as one that took it, so the run hides that value in all it
 * keeps, though it may be over long before the call is decided.
 */
const heldPasswordNote =
  (automation: AutomationContext) =>
  (call: ChatToolCall): void => {
    passwordsOfCall(call.name, call.arguments).forEach((password) => {
      // eslint-disable-next-line functional/no-expression-statements -- the chain's ledger is a mutable set by design (`write-only-values.ts`)
      automation.writeOnly?.called.recordPassword(password)
    })
  }

/**
 * The agent and its tools as this run drives them. In a run received mail
 * started (or one such a run started: a call, a record event), every write and every outbound call waits for a person whatever the
 * agent's approval mode says, but the two writes the trigger's `agentAllow`
 * lets run (`mail-run-hold-service.ts`); any other tool is held too.
 */
export const actingOnRun = (
  agent: Agent,
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
) => {
  const runAction = runActionInRun(runContext)
  const noteHeldCall = heldPasswordNote(automation)
  if (automation.mailOrigin === undefined) return { agent, noteHeldCall, tools: { runAction } }
  // Only the email trigger's own run may let its two writes run at once.
  const allow = automation.trigger?.type === 'email' ? (automation.trigger.agentAllow ?? []) : []
  return {
    agent: agentHeldOnMailRun(agent, allow),
    noteHeldCall,
    holdsEachCall: true as const,
    tools: {
      runAction,
      requiresApproval: (call: ChatToolCall) => isHeldOnMailRun(call.name, allow),
    },
  }
}
