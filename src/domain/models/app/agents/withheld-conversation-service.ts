/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The past conversations an administrator's session does not open until she
 * signs in with her passkey, in an app that requires one of its administrators
 * (`auth.passkeys.requireForAdmin`): those that may quote a file of the server.
 *
 * A conversation is one when its agent holds a `computer.*` tool today, or when
 * a `computer.*` call was made in it, so an agent that lost the tool or left
 * the app opens nothing it read. To such a session the conversation is one the
 * app does not have, and nothing of it is sent to another agent.
 */

import { administratorHeldForPasskey } from '@/domain/models/app/auth/passkeys-service'
import { holdsComputerTool } from './administrator-act-validation'
import { isComputerAction } from './computer-agent-validation'
import type { PersonStanding } from './administrator-act-validation'
import type { Agent } from './agent'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/** What a session is not shown: the talks of these agents, and any where a file tool ran. */
export interface WithheldConversations {
  /** The agents holding a `computer.*` tool today. */
  readonly agents: ReadonlyArray<string>
}

type AgentsApp = AdminRoleResolvable & {
  readonly auth?: object
  readonly agents?: ReadonlyArray<Pick<Agent, 'name' | 'tools'>>
}

/** The conversations withheld from this person's session; `undefined`: none is. */
export const conversationsWithheldFrom = (
  person: PersonStanding,
  app: AgentsApp | undefined
): WithheldConversations | undefined =>
  app !== undefined && administratorHeldForPasskey(person, app)
    ? { agents: (app.agents ?? []).filter(holdsComputerTool).map((agent) => agent.name) }
    : undefined

/** One past conversation, as the rule reads it: its agent, and the calls made in it. */
export interface JudgedConversation {
  readonly agentName: string | null
  readonly calls: ReadonlyArray<{ readonly name: string }>
}

/** Is this conversation one the session is not shown? */
export const isConversationWithheld = (
  withheld: WithheldConversations | undefined,
  { agentName, calls }: JudgedConversation
): boolean =>
  withheld !== undefined &&
  ((agentName !== null && withheld.agents.includes(agentName)) ||
    calls.some((call) => isComputerAction(call.name)))

/**
 * What agents remember of her, less what those of a withheld conversation do,
 * since a remembered fact repeats what the agent answered. It is left out
 * whichever agent sharing the memory is asked. `readFiles`: the agents a
 * `computer.*` call was made with in one of her conversations.
 */
export const factsShownTo = <F extends { readonly agentName: string }>(
  withheld: WithheldConversations | undefined,
  readFiles: ReadonlyArray<string>,
  facts: ReadonlyArray<F>
): ReadonlyArray<F> => {
  if (withheld === undefined) return facts
  const agents = new Set([...withheld.agents, ...readFiles])
  return facts.filter((fact) => !agents.has(fact.agentName))
}
