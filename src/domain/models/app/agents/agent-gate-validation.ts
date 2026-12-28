/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules every agent tool call is judged by, on every surface ([internal ref] D2).
 *
 * Pure decisions only: whether the agent's allowlist and role permit a call,
 * whether its approval rule holds the call for a human, and what its declared
 * limits resolve to. The counters those limits are checked against are process
 * state and live behind the `AgentGuard` port.
 */

import {
  hasCreatePermissionForRoles,
  hasDeletePermissionForRoles,
  hasReadPermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { checkPermissionWithAdminOverride } from '@/domain/models/app/auth/permissions'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import {
  isAdministratorAct,
  isAdministratorActRefused,
  type PersonStanding,
} from './administrator-act-validation'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { AgentAction } from '@/domain/models/app/agents/tools'

/**
 * The actions that change the owner's computer: a file written, moved or
 * copied in her folders, a document or a page opened on her screen, text put
 * on her clipboard over what she had copied. Each waits for a person whatever
 * the agent's approval rule says ([internal ref] D5).
 */
const ALWAYS_HELD_ACTIONS: ReadonlySet<string> = new Set([
  'computer.write',
  'computer.move',
  'computer.copy',
  'computer.open',
  'computer.clipboard',
])

/**
 * Is this call held alone, the turn going on without it? A change to the
 * owner's computer waits for a person while the agent carries on: its
 * approval runs that call and nothing after it.
 */
export const isHeldAlone = (action: string): boolean => ALWAYS_HELD_ACTIONS.has(action)

/**
 * The first folder a `computer.*` call names that the agent's
 * `tools.computer.folders` does not grant, or `undefined` when it names only
 * granted folders (or is not a computer call). Read before the call runs, so a
 * folder outside the grant is never touched. A folder the model writes as
 * anything but text (a list, a number) is refused too: the step would read it
 * as its text, and `["payroll"]` would name a folder this check never saw.
 */
export const ungrantedComputerFolder = (
  agent: Agent,
  action: string,
  args: Readonly<Record<string, unknown>>
): string | undefined => {
  if (!action.startsWith('computer.')) return undefined
  const granted: readonly string[] = agent.tools?.computer?.folders ?? []
  return [args['folder'], args['toFolder']]
    .filter((folder) => folder !== undefined && folder !== null)
    .map((folder) => (typeof folder === 'string' ? folder : JSON.stringify(folder)))
    .find((folder) => !granted.includes(folder))
}

/**
 * Does the agent's approval rule hold this action for a human?
 *
 * `mode: 'all'` holds every action, `mode: 'selective'` the actions it lists,
 * `mode: 'none'` (the default) none. A change to the owner's computer is
 * always held ({@link ALWAYS_HELD_ACTIONS}). The rule is per TOOL CALL: the action is
 * the call's name (`record.create`), on every surface alike.
 */
export const requiresApproval = (agent: Agent, action: string): boolean => {
  if (ALWAYS_HELD_ACTIONS.has(action)) return true
  const mode = agent.approval?.mode ?? 'none'
  if (mode === 'all') return true
  if (mode === 'selective') return (agent.approval?.required ?? []).includes(action)
  return false
}

/**
 * The actions an agent may never take while it answers a person.
 *
 * `code.runTypescript` runs code on the server. Code an operator writes into an
 * automation step is the operator's; code a model writes in reply to a person
 * is hers, so an agent people can address may not hold the action at all
 * (refused at config validation), and this list is the runtime's second guard.
 */
const CALLER_REFUSED_ACTIONS: ReadonlySet<string> = new Set(['code.runTypescript'])

/** May an agent answering a person never offer or take this action? */
export const isActionRefusedToCaller = (action: string): boolean =>
  CALLER_REFUSED_ACTIONS.has(action)

/**
 * The actions that reach outside the app on the operator's behalf: a mail sent
 * through her mailer, a request from her server, a file written to or removed
 * from her storage. While an agent answers a person, each waits for a human,
 * whatever the agent's `approval` says, and the person who asked may not be
 * the one who approves it (see {@link mayApproveOwnRequest}).
 */
const PERSON_HELD_SIDE_EFFECTS: ReadonlySet<string> = new Set([
  'email.send',
  'http.request',
  'file.upload',
  'file.delete',
])

/** Is this an action that, asked for by a person, waits for someone else's approval? */
export const isPersonHeldSideEffect = (action: string): boolean =>
  PERSON_HELD_SIDE_EFFECTS.has(action)

/** The record writes a chat asks the person to confirm, as the generic chat does. */
const CONFIRMED_RECORD_WRITES: ReadonlySet<string> = new Set([
  'record.create',
  'record.update',
  'record.delete',
])

/**
 * Does a call wait for a human when the agent answers a person?
 *
 * Everything {@link requiresApproval} holds, plus the side effects of
 * {@link isPersonHeldSideEffect} always, plus a record write unless the agent
 * declares `approval: { mode: 'none' }` explicitly: an agent in a chat asks
 * before it changes data, like the generic chat, unless its author said not to.
 */
export const requiresApprovalAnsweringPerson = (agent: Agent, action: string): boolean => {
  if (requiresApproval(agent, action) || isPersonHeldSideEffect(action)) return true
  return CONFIRMED_RECORD_WRITES.has(action) && agent.approval?.mode !== 'none'
}

/**
 * Step 4 of a tool call: does it wait for a human? Answering a person, by
 * {@link requiresApprovalAnsweringPerson}; otherwise by the agent's approval
 * rule alone.
 */
export const waitsForHuman = (agent: Agent, action: string, answeringPerson: boolean): boolean =>
  answeringPerson ? requiresApprovalAnsweringPerson(agent, action) : requiresApproval(agent, action)

/** What a held call says about who asked for it and how. */
export interface HeldCallRequest {
  readonly action: string
  /** What set the agent in motion: `chat`, `execute`, a schedule, an automation, mail. */
  readonly originKind: string | undefined
  /** The account that asked, when a person did. */
  readonly requestedById: string | undefined
}

/**
 * May the person who asked for a held call approve it herself? Not a call she
 * asked for through the execute endpoint, nor a side effect of
 * {@link isPersonHeldSideEffect} she asked for in a chat, unless she is
 * admin-equivalent: otherwise the hold would only ask her to repeat what she
 * asked for. She may always reject it.
 */
export const mayApproveOwnRequest = (
  request: Pick<HeldCallRequest, 'action' | 'originKind'>,
  adminEquivalent: boolean
): boolean =>
  adminEquivalent || (request.originKind !== 'execute' && !isPersonHeldSideEffect(request.action))

/**
 * May this reader list, read or decide a held call? A call held in someone's
 * chat belongs to her conversation: only she and admin-equivalent readers see
 * it. Any other held call is seen by whoever reaches the agent's approvals.
 */
export const mayReadHeldCall = (
  request: Pick<HeldCallRequest, 'originKind' | 'requestedById'>,
  reader: { readonly userId: string | undefined; readonly adminEquivalent: boolean }
): boolean =>
  request.originKind !== 'chat' ||
  reader.adminEquivalent ||
  (reader.userId !== undefined && reader.userId === request.requestedById)

/**
 * The CRUD verb each record action needs on its table.
 *
 * Every record action MUST appear here: an unmapped action has no verb to
 * check, so an omission would skip the table-permission gate rather than
 * fail closed. `record.list` reads many rows, so it needs `read`.
 */
export const RECORD_ACTION_TO_PERMISSION: Readonly<
  Record<string, 'read' | 'create' | 'update' | 'delete'>
> = {
  'record.read': 'read',
  'record.list': 'read',
  'record.create': 'create',
  'record.update': 'update',
  'record.delete': 'delete',
}

/**
 * The record actions: in a chat, the agent's data tools on the tables of the
 * person chatting, offered whatever its `tools.actions` lists; with nobody
 * asking, the ones its `tools.actions` grants on its `tools.tables`.
 */
export const RECORD_ACTIONS: ReadonlyArray<AgentAction> = [
  'record.read',
  'record.list',
  'record.create',
  'record.update',
  'record.delete',
]

/** Is this one of the record actions ({@link RECORD_ACTIONS})? */
export const isRecordAction = (action: string): boolean =>
  RECORD_ACTION_TO_PERMISSION[action] !== undefined

/**
 * Does an explicit table permission deny the role this record action?
 *
 * `false` when the action is not a record action or no rule constrains it.
 * The built-in `admin` and the app's top role outrank any rule.
 */
export const isRoleDeniedTableAction = (
  input: { readonly role: string; readonly table: string; readonly action: string },
  app: App | undefined
): boolean => {
  const permission = RECORD_ACTION_TO_PERMISSION[input.action]
  if (permission === undefined) return false
  const rule = app?.tables?.find((candidate) => candidate.name === input.table)?.permissions?.[
    permission
  ]
  if (rule === undefined) return false
  return !checkPermissionWithAdminOverride(
    isAdminEquivalent(input.role, app ?? {}),
    rule,
    input.role
  )
}

/**
 * The person a chat agent answers, as the gates judge her: her account role,
 * how she signed in, the records route's effective roles on the table the call
 * names, and whether she is signed in at all.
 */
export interface AgentCallerGrant extends PersonStanding {
  readonly effectiveRoles: readonly string[]
  readonly signedOut: boolean
}

/** The records API's own table gate for one record verb, over `roles`. */
const recordsApiAdmits = (
  table: NonNullable<App['tables']>[number],
  verb: 'read' | 'create' | 'update' | 'delete',
  roles: readonly string[],
  app: App
): boolean => {
  if (verb === 'create') return hasCreatePermissionForRoles(table, roles, app)
  if (!hasReadPermissionForRoles(table, roles, app)) return false
  if (verb === 'read') return true
  return verb === 'update'
    ? hasUpdatePermissionForRoles(table, roles, app)
    : hasDeletePermissionForRoles(table, roles, app)
}

/**
 * Does the person a chat agent answers lack the standing to make this call
 * herself? An agent's reach is a ceiling on her, never a grant: a record action
 * passes only where the records API would let HER perform it on that table, an
 * `auth.*` or `computer.*` action only for a caller who administers the app
 * here (the admin API's own bar), and a visitor signed in to nothing makes no
 * record or `auth.*` action through an agent at all — there is no one to judge her rows for — and a
 * record action on a table the app does not declare is refused as the records
 * API refuses it. Code
 * ({@link isActionRefusedToCaller}) never runs for anyone.
 *
 * The row-level rules and field write audiences are judged again at execution,
 * as the caller, by the record actions themselves.
 */
export const isCallerDeniedAgentAction = (
  input: {
    readonly action: string
    readonly table: string | undefined
    readonly caller: AgentCallerGrant
  },
  app: App | undefined
): boolean => {
  const { action, caller } = input
  if (isActionRefusedToCaller(action)) return true
  if (isAdministratorAct(action)) {
    return isAdministratorActRefused(action, { caller, setGoingBy: undefined }, app)
  }
  return isCallerDeniedRecordAction(input, app)
}

/** The record half of {@link isCallerDeniedAgentAction}; `false` for any other action. */
const isCallerDeniedRecordAction = (
  input: {
    readonly action: string
    readonly table: string | undefined
    readonly caller: AgentCallerGrant
  },
  app: App | undefined
): boolean => {
  const verb = RECORD_ACTION_TO_PERMISSION[input.action]
  if (verb === undefined) return false
  if (input.caller.signedOut) return true
  // A table the app does not declare is one the records API answers her as unknown.
  const table = app?.tables?.find((candidate) => candidate.name === input.table)
  if (app === undefined || table === undefined) return true
  return !recordsApiAdmits(table, verb, input.caller.effectiveRoles, app)
}

/** Why an agent may not make a call; `undefined` when it may. */
export type AgentToolRefusal = 'action-not-allowed' | 'table-not-allowed' | 'role-denied'

/**
 * The allowlist-and-role double gate for one agent action.
 *
 * With nobody asking (an automation step, a schedule, a structured execute),
 * both must allow the call: the action and its table must be in the agent's
 * `tools` allowlist (an agent with no `tools` has no access at all), and the
 * agent's role must hold the table permission the action needs. The allowlist
 * can therefore only ever narrow a role, never widen it.
 *
 * Answering a person in a chat (`answeringPerson`), the agent acts as her: a
 * record action passes here whatever its `tools` and `role` say, and is judged
 * by her own standing instead ({@link isCallerDeniedAgentAction}); any other
 * action must still be in `tools.actions`.
 */
export const agentToolRefusal = (
  agent: Agent,
  call: { readonly action: string; readonly table: string | undefined },
  app: App | undefined,
  answeringPerson = false
): AgentToolRefusal | undefined => {
  if (answeringPerson) return chatActionRefusal(agent, call.action)
  const { tools } = agent
  if (tools === undefined) return 'action-not-allowed'
  if (!(tools.actions as readonly string[]).includes(call.action)) return 'action-not-allowed'
  if (call.table === undefined) return undefined
  if (!(tools.tables ?? []).includes(call.table)) return 'table-not-allowed'
  return isRoleDeniedTableAction({ role: agent.role, table: call.table, action: call.action }, app)
    ? 'role-denied'
    : undefined
}

/** In a chat: a record action always passes here; any other must be in `tools.actions`. */
const chatActionRefusal = (agent: Agent, action: string): AgentToolRefusal | undefined =>
  isRecordAction(action) ||
  (agent.tools?.actions as readonly string[] | undefined)?.includes(action)
    ? undefined
    : 'action-not-allowed'

/** System default operational limits applied when a field is omitted. */
export const DEFAULT_AGENT_LIMITS = {
  maxActionsPerMinute: 30,
  maxTokensPerDay: 200_000,
  maxConcurrentTasks: 5,
} as const

/** Fully-resolved limits — every field present after default merging. */
export interface ResolvedAgentLimits {
  readonly maxActionsPerMinute: number
  readonly maxTokensPerDay: number
  readonly maxConcurrentTasks: number
}

/** Merge an agent's declared `limits` with the system defaults. */
export const resolveAgentLimits = (
  declared: Partial<ResolvedAgentLimits> | undefined
): ResolvedAgentLimits => ({
  maxActionsPerMinute: declared?.maxActionsPerMinute ?? DEFAULT_AGENT_LIMITS.maxActionsPerMinute,
  maxTokensPerDay: declared?.maxTokensPerDay ?? DEFAULT_AGENT_LIMITS.maxTokensPerDay,
  maxConcurrentTasks: declared?.maxConcurrentTasks ?? DEFAULT_AGENT_LIMITS.maxConcurrentTasks,
})

/**
 * Actions per minute an agent may take for the role it acts under — the same
 * proportion a person with that role is held to. An unknown role gets the most
 * restrictive ceiling.
 */
export const roleActionCeiling = (role: string): number =>
  ({ admin: 60, member: 30, viewer: 10 })[role] ?? 10
