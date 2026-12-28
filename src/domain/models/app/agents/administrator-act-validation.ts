/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an agent does that only an administrator may ask of it, and who may.
 *
 * Two families: `auth.*` decides who enters the app and with what powers, and
 * `computer.*` reaches the files of the machine the app runs on. Whoever stands
 * behind such a call, by asking for it, by approving it or by letting the turn
 * that makes it go on, is judged here, by her role AND by how she signed in:
 * an app that requires a passkey of its administrators
 * (`auth.passkeys.requireForAdmin`) requires it of the act, whichever road the
 * call came by. A call nobody stands behind (an automation's, a schedule's) is
 * its author's, and is not judged here.
 */

import {
  administratorAdmits,
  administratorHeldForPasskey,
} from '@/domain/models/app/auth/passkeys-service'
import { isComputerAction } from './computer-agent-validation'
import type { Agent } from './agent'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/**
 * A person standing behind an agent's call: her role, and how the session she
 * acts from was opened. The sign-in method is a required key, `undefined` for
 * an API key or no session, so that a road which does not say it does not compile.
 */
export interface PersonStanding {
  readonly role: string
  readonly signInMethod: string | null | undefined
}

type PasskeyApp = (AdminRoleResolvable & { readonly auth?: object }) | undefined

const isAccountAction = (action: string): boolean => action.startsWith('auth.')

/** Is this an action only an administrator may ask an agent for? */
export const isAdministratorAct = (action: string): boolean =>
  isAccountAction(action) || isComputerAction(action)

/** Who stands behind one agent call: whoever the agent answers, and whoever set its turn going. */
export interface CallStanding {
  readonly caller: (PersonStanding & { readonly signedOut: boolean }) | undefined
  readonly setGoingBy: PersonStanding | undefined
}

/**
 * Nobody stands behind the call: its author wrote what runs it (an automation,
 * a schedule), or its surface offers no agent action. An automation keeps this
 * even when a person started it: what it does is its author's, and who may
 * start it is `requiredRole`.
 */
export const NOBODY_BEHIND = {
  caller: undefined,
  setGoingBy: undefined,
} as const satisfies CallStanding

/**
 * Must this call be refused for the people behind it?
 *
 * Whoever the agent answers must administer the app here. Whoever only let the
 * call or its turn go on (an approver, a person starting a schedule by hand)
 * needs no such role, but an administrator does it from a passkey session where
 * the app requires one of her.
 */
export const isAdministratorActRefused = (
  action: string,
  { caller, setGoingBy }: CallStanding,
  app: PasskeyApp
): boolean => {
  if (!isAdministratorAct(action)) return false
  if (caller !== undefined && (caller.signedOut || !administratorAdmits(caller, app ?? {})))
    return true
  return setGoingBy !== undefined && administratorHeldForPasskey(setGoingBy, app ?? {})
}

/** Does this agent hold a `computer.*` tool? Only administrators are admitted to such an agent. */
export const holdsComputerTool = (agent: Pick<Agent, 'tools'> | undefined): boolean =>
  (agent?.tools?.actions ?? []).some(isComputerAction)

/**
 * Is this agent, to this person, one the app does not have? An agent holding a
 * `computer.*` tool is, unless she administers the app here. `false` for any
 * other agent, whose `permissions.trigger` alone decides.
 */
export const isAgentClosedTo = (
  agent: Pick<Agent, 'tools'> | undefined,
  person: { readonly role: string | undefined; readonly signInMethod: string | null | undefined },
  app: PasskeyApp
): boolean => holdsComputerTool(agent) && !administratorAdmits(person, app ?? {})

/**
 * Must somebody else approve this held call? Whoever this person is, she may
 * still reject it.
 *
 * - An `auth.*` call decides who enters the app and with what powers: an
 *   administrator alone approves it, whatever the agent's role and whoever asked
 *   for it. The rule is the family's, so a new action of it needs no line here.
 * - Any call of an agent holding a `computer.*` tool, and a `computer.*` call of
 *   any agent, waits for her passkey when she is an administrator.
 *
 * Where the app requires a passkey of its administrators, both ask for it.
 */
export const isApprovalForSomeoneElse = (
  held: { readonly action: string; readonly agent: Pick<Agent, 'tools'> | undefined },
  approver: PersonStanding,
  app: PasskeyApp
): boolean => {
  if (isAccountAction(held.action) && !administratorAdmits(approver, app ?? {})) return true
  return (
    (isComputerAction(held.action) || holdsComputerTool(held.agent)) &&
    administratorHeldForPasskey(approver, app ?? {})
  )
}
