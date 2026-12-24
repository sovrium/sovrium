/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Agent } from './agent'
import type { AgentAction } from './tools'

/**
 * An agent acting on a received email waits for a person before it writes or
 * reaches outside the app.
 *
 * The message is data a stranger wrote: nothing in Sovrium relies on the model
 * refusing an instruction written in it. So in a run an email trigger
 * started, every action that writes or leaves the app is held for a person's
 * approval whatever the agent's own `approval.mode` says, and its reads run.
 * The trigger's `agentAllow` may let `record.create` and `record.update` run
 * at once: a write inside the app, recorded and reversible. Any tool that is
 * not an agent action (an MCP server's) is held too.
 *
 * Keyed by every agent action, so an action added to the schema without a
 * decision here does not compile.
 */
const HELD_ON_MAIL_RUN: Readonly<Record<AgentAction, boolean>> = {
  'record.read': false,
  'record.list': false,
  'record.create': true,
  'record.update': true,
  'record.delete': true,
  'state.get': false,
  'state.set': true,
  'state.increment': true,
  'state.delete': true,
  'state.list': false,
  'http.request': true,
  'ai.generate': false,
  'ai.classify': false,
  'ai.extract': false,
  'code.runTypescript': true,
  'email.send': true,
  'auth.createUser': true,
  'auth.assignRole': true,
  'auth.banUser': true,
  'auth.unbanUser': true,
  'file.upload': true,
  'file.download': false,
  'file.delete': true,
  'file.list': false,
  'file.getMetadata': false,
  'browser.use': true,
  'manual.search': false,
  'manual.read': false,
  'computer.list': false,
  'computer.read': false,
  'computer.search': false,
  'computer.notify': false,
  'computer.write': true,
  'computer.move': true,
  'computer.copy': true,
  'computer.open': true,
  'computer.clipboard': true,
}

/** The actions an email trigger's `agentAllow` may let run at once. */
const ALLOWABLE: ReadonlySet<string> = new Set(['record.create', 'record.update'])

const isAgentAction = (action: string): action is AgentAction =>
  Object.hasOwn(HELD_ON_MAIL_RUN, action)

/**
 * Whether `action` (an agent action, or any other tool name) waits for a
 * person in a run started by mail. `allow` is the trigger's `agentAllow`;
 * only the two allowable writes in it are honoured.
 */
export const isHeldOnMailRun = (action: string, allow: readonly string[]): boolean => {
  if (!isAgentAction(action)) return true
  if (!HELD_ON_MAIL_RUN[action]) return false
  return !(ALLOWABLE.has(action) && allow.includes(action))
}

/**
 * The agent as a run started by mail drives it: its approval rule widened to
 * hold every action {@link isHeldOnMailRun} holds, its timeout and escalation
 * kept, so a held call is decided and expires as any approval rule's held
 * call does.
 */
export const agentHeldOnMailRun = (agent: Agent, allow: readonly string[]): Agent => ({
  ...agent,
  approval: {
    ...agent.approval,
    mode: 'selective',
    required: (Object.keys(HELD_ON_MAIL_RUN) as readonly AgentAction[]).filter((action) =>
      isHeldOnMailRun(action, allow)
    ),
  },
})
