/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The config rules of an agent holding `computer.*` tools, refused when the
 * app is validated, so it never starts ([internal ref] D5).
 *
 * - Only the team reaches it: an agent people may chat with, beyond the
 *   admins, may not hold a computer tool. A person in a chat would steer what
 *   it does on the owner's computer.
 * - Read, then send, only with a person in between: an agent that reads files
 *   and holds an action sending data out of the app must list that action in
 *   `approval.required`; one that reads files and reaches an MCP server must
 *   hold every call (`approval.mode: all`), since what an MCP tool sends is
 *   not known in advance. A file someone dropped in a folder may carry
 *   instructions the model follows.
 */

import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import type { AgentAction } from './tools'

/**
 * Whether each agent action sends data out of the app, to someone the owner
 * did not choose at config time. Keyed by every agent action, so an action
 * added to the schema without a decision here does not compile.
 */
const SENDS_OUT: Readonly<Record<AgentAction, boolean>> = {
  'record.read': false,
  'record.list': false,
  'record.create': false,
  'record.update': false,
  'record.delete': false,
  'state.get': false,
  'state.set': false,
  'state.increment': false,
  'state.delete': false,
  'state.list': false,
  'http.request': true,
  'ai.generate': false,
  'ai.classify': false,
  'ai.extract': false,
  // The code a model writes reaches the network itself (it runs unsandboxed): a read could leave in it.
  'code.runTypescript': true,
  'email.send': true,
  'auth.createUser': true,
  'auth.assignRole': false,
  'auth.banUser': false,
  'auth.unbanUser': false,
  'file.upload': true,
  'file.download': false,
  'file.delete': false,
  'file.list': false,
  'file.getMetadata': false,
  'browser.use': true,
  'manual.search': false,
  'manual.read': false,
  'computer.list': false,
  'computer.read': false,
  // A search reads names, so it counts as a read; it sends nothing itself.
  'computer.search': false,
  'computer.notify': false,
  'computer.write': false,
  'computer.move': false,
  'computer.copy': false,
  'computer.open': false,
  // Text pasted on this computer, never sent anywhere; every call waits for a person anyway.
  'computer.clipboard': false,
}

/** Does this agent action send data out of the app? */
export const sendsOut = (action: string): boolean =>
  (SENDS_OUT as Readonly<Record<string, boolean>>)[action] === true

/** The tools that hand the model what a folder holds: a file's text, or the names it holds. */
const READING_ACTIONS: ReadonlySet<string> = new Set(['computer.read', 'computer.search'])

/** What the name of every `computer.*` tool begins with. */
export const COMPUTER_TOOL_PREFIX = 'computer.'

/** Is this a `computer.*` tool? */
export const isComputerAction = (action: string): boolean => action.startsWith(COMPUTER_TOOL_PREFIX)

/** The part of an agent these rules read. */
interface LooseComputerAgent {
  readonly name?: string
  readonly tools?: { readonly actions?: ReadonlyArray<string> } | undefined
  readonly permissions?: { readonly trigger?: unknown } | undefined
  readonly approval?:
    { readonly mode?: string; readonly required?: ReadonlyArray<string> } | undefined
  readonly mcp?: { readonly servers?: ReadonlyArray<unknown> } | undefined
}

/** The part of the app these rules read. */
interface LooseAppForComputerAgents {
  readonly agents?: ReadonlyArray<LooseComputerAgent>
}

/** Do people beyond the admins reach the agent? Absent `trigger`: every signed-in person does. */
const reachedBeyondAdmins = (agent: LooseComputerAgent): boolean => {
  const trigger = agent.permissions?.trigger
  if (trigger === 'none') return false
  if (!Array.isArray(trigger)) return true
  return trigger.some((role) => typeof role !== 'string' || !isAdminEquivalent(role, {}))
}

/** A computer tool on an agent people beyond the admins may chat with. */
const reachRefusal = (name: string, agent: LooseComputerAgent): string | undefined => {
  const tool = (agent.tools?.actions ?? []).find(isComputerAction)
  return tool === undefined || !reachedBeyondAdmins(agent)
    ? undefined
    : `Agent '${name}' holds '${tool}', but people other than admins can chat with it (permissions.trigger). Only the team may steer an agent on the owner's computer: set permissions.trigger to ['admin'], or 'none' so only automations and its schedule run it.`
}

/** Does the agent's approval rule hold `action` for a person? */
const holds = (agent: LooseComputerAgent, action: string): boolean =>
  agent.approval?.mode === 'all' ||
  (agent.approval?.mode === 'selective' && (agent.approval.required ?? []).includes(action))

/** An agent reading files beside MCP servers whose calls do not all wait for a person. */
const readBesideServersRefusal = (
  name: string,
  agent: LooseComputerAgent,
  reading: string
): string | undefined => {
  const servers = (agent.mcp?.servers ?? []).map(String)
  if (servers.length === 0 || agent.approval?.mode === 'all') return undefined
  const named = servers.map((server) => `'${server}'`).join(', ')
  return `Agent '${name}' holds '${reading}' and reaches the MCP server${servers.length > 1 ? 's' : ''} ${named}: a file it reads could make it send what the file holds out of the app. Set approval: { mode: all } so a person approves each call, or remove the server or the read.`
}

/** A file read and an outbound action that does not wait for a person. */
const readThenSendRefusal = (name: string, agent: LooseComputerAgent): string | undefined => {
  const actions = agent.tools?.actions ?? []
  const reading = actions.find((action) => READING_ACTIONS.has(action))
  if (reading === undefined) return undefined
  const unheld = actions.find((action) => sendsOut(action) && !holds(agent, action))
  return unheld === undefined
    ? readBesideServersRefusal(name, agent, reading)
    : `Agent '${name}' holds '${reading}' and '${unheld}': a file it reads could make it send what the file holds out of the app. List '${unheld}' in approval.required (approval: { mode: selective, required: ['${unheld}'] }), or remove one of the two.`
}

/** The first refusal of an agent holding computer tools in `app`, or `undefined`. */
export const validateComputerAgents = (app: LooseAppForComputerAgents): string | undefined =>
  (app.agents ?? [])
    .map((agent) => {
      const name = agent.name ?? '<unnamed>'
      return reachRefusal(name, agent) ?? readThenSendRefusal(name, agent)
    })
    .find((refusal) => refusal !== undefined)
