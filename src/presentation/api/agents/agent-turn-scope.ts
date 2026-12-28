/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The principal a DECLARED agent's chat turn acts as — one rule for every road
 * that runs one: `POST /api/ai/chat` and its stream with an `agent`, and the
 * edit and regenerate of a stored conversation held with one.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { isSystemAgentName } from '@/domain/models/app/agents/agent-identity'
import { mayTriggerAgentNamed } from '@/presentation/api/agents/agent-trigger-guard'
import { findDeclaredAgent, resolveAgentTurnBinding, type AgentTurnBinding } from './agent-chat'
import { resolveUserPrincipal, type ChatReader } from './chat-read-scope'
import { toToolCallTables } from './chat-tool-calling'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Whether the caller may talk to the agent a chat names: the question every road
 * into that chat asks, its messages and its files alike. The built-in System
 * Agent answers whoever its chat is drawn for, reading as the caller; a declared
 * agent answers whom its trigger grant admits (`mayTriggerAgentNamed`).
 */
export const mayTalkToAgent = (c: Context, app: App, agentName: string) =>
  isSystemAgentName(agentName) ? Effect.succeed(true) : mayTriggerAgentNamed(c, app, agentName)

/** The binding of an agent-bound turn and the principal its tools read as. */
export interface AgentTurnScope {
  readonly binding: AgentTurnBinding
  readonly userRole: string
  readonly effectiveRoles: readonly string[]
  readonly reader: ChatReader
}

/**
 * The scope of a turn with the declared agent `agentName`, or `undefined` when
 * the app declares no such agent or the caller may not trigger it — both read
 * as an agent that does not exist.
 *
 * In a chat a declared agent acts as the person talking to it, with her full
 * access: its tools read and write as her (her role, her groups, her field and
 * row rules), and neither the agent's `role` nor its `tools.tables` narrows
 * them. A visitor signed in to nothing, using an agent open to everyone, is
 * read as the records API reads a request with no session. The agent's `role`
 * still keys its rate limit and the approver level of a held call, which are
 * the agent's, not the person's.
 *
 * The tables its prompt describes are built here, per turn, from that same
 * reader: the ones her tools read, with the fields she may read. A table she
 * may not read or whose list admits her no row is named nowhere in what the
 * model is sent.
 */
export const resolveDeclaredAgentTurnScope = (c: Context, app: App, agentName: string) =>
  Effect.gen(function* () {
    const agent = findDeclaredAgent(app, agentName)
    // Its trigger grant, as on every road into an agent; refused as undeclared.
    if (agent === undefined || !(yield* mayTalkToAgent(c, app, agentName))) return undefined
    const person = yield* resolveUserPrincipal(c, app)
    const tables = yield* toToolCallTables(app, person.reader)
    const scope: AgentTurnScope = {
      binding: resolveAgentTurnBinding(
        app,
        agent,
        { tables, userRole: person.userRole },
        yield* ProcessEnv
      ),
      userRole: person.userRole,
      effectiveRoles: person.effectiveRoles,
      reader: person.reader,
    }
    return scope
  })
