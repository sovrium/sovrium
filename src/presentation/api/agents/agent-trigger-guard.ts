/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who may invoke — or read back — a declared agent.
 *
 * `agent.permissions.trigger` has been in `AppSchema` and in the published docs
 * since agents shipped, describing itself as "Who can trigger this agent",
 * `'all'` / `'authenticated'` / role array. Nothing read it. Every
 * `/api/agents/*` invocation and readback route was reachable with no caller
 * identity at all, which meant an anonymous request drove the operator's LLM on
 * the operator's key, and — worse — read back every agent's `systemPrompt`,
 * `taskPrompt` and tool allowlist: precisely the material needed to aim a prompt
 * injection at the unauthenticated execute path. This module is the gate that
 * grant always described.
 *
 * ## Three decisions the ladder itself does not make
 *
 * **1. Undeclared means `'authenticated'`, normalised HERE rather than through
 * an `UndeclaredPolicy`.** There are six named undeclared policies and not one
 * of them means "any session" — they are `deny`, `open`, `admin-only`,
 * `member-only`, `any-non-viewer` and a caller-computed grant. Rather than mint
 * a seventh variant for a single call site, the absent grant is normalised to
 * the `'authenticated'` rung before evaluation, so the ladder sees a declared
 * permission and the policy's undeclared branch is unreachable. Secure by
 * default without being a hard lock: an operator who wants a public agent says
 * so with `trigger: 'all'`.
 *
 * The default can never brick a deployment, because an app that declares
 * `agents` without `auth` is rejected at boot — there
 * is always a way to hold a session.
 *
 * **2. `evaluatePermission`, never `hasPermission`.** The predecessor's own
 * docstring says it is "ONLY VALID FOR AN ALREADY-AUTHENTICATED CALLER": its
 * signature carries a bare `userRole: string` with no way to express "no
 * session", so `'authenticated'` is satisfied unconditionally there. A gate
 * built on it would admit every anonymous caller at exactly the rung meant to
 * be the secure default. `evaluatePermission`'s optional caller is what makes
 * anonymity representable, which is the whole reason that module exists.
 *
 * **3. `unauthorized` and `denied` both collapse to 404.** The evaluator
 * deliberately splits them so a caller can answer 401 ("sign in") where that
 * leaks nothing. This surface must not: the agent NAME is in the URL, so a
 * distinguishable status would let an anonymous caller enumerate a deployment's
 * agents. Collapsing the two is the call site's job, and it is done here.
 */

import { Effect } from 'effect'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { isAgentClosedTo } from '@/domain/models/app/agents/administrator-act-validation'
import {
  classifyPermissionRung,
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  permits,
  SESSION_WITH_UNRESOLVED_ROLE,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { callerAdministers } from '@/presentation/api/runtime/administrator-door'
import { agentNotFound, findAgent } from '@/presentation/api/runtime/agent-lookup'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { Context } from 'hono'

/**
 * What an agent that declares no `permissions.trigger` grants: any signed-in
 * caller, and nobody else. Normalised into a declared rung — see the module
 * docstring, decision 1.
 */
const UNDECLARED_TRIGGER: PermissionValue = 'authenticated'

/**
 * A grant the guard decides: a permission, or `'none'`, the agent's own
 * `permissions.trigger` value that admits no person at all, admins included
 * (its approvals alone open to admins: {@link checkApprovalsPermission}).
 */
type AgentGrant = PermissionValue | 'none'

/** One question the guard answers: a grant, and the agent it opens when it opens one. */
interface AgentQuestion {
  readonly grant: AgentGrant
  /**
   * The agent to reach. One holding a `computer.*` tool admits administrators
   * alone, on a session its app accepts of them (`isAgentClosedTo`).
   */
  readonly agent?: Agent | undefined
}

/**
 * `admin-outranks-role-list` mirrors the table-permission behaviour this path
 * already follows elsewhere: an admin satisfies any declared role array.
 *
 * `whenUndeclared` is unreachable — every value reaching the evaluator has been
 * normalised above — but the policy pair is required by design, so the
 * secure-by-default variant is named rather than an arbitrary one.
 */
const TRIGGER_POLICY = {
  whenUndeclared: DENY_WHEN_UNDECLARED,
  adminOverride: 'admin-outranks-role-list',
} as const

/**
 * Decide one permission against a caller whose role is ALREADY in hand.
 *
 * Pure — it issues no query, which is what lets a batch of permissions share a
 * single role lookup. `role` is `undefined` both when there is no session and
 * when the rung never needed one; the two are distinguished by `session`.
 */
const decide = (
  permission: AgentGrant,
  session: { readonly userId: string } | undefined,
  role: string | undefined,
  app: AdminRoleResolvable | undefined
): boolean => {
  if (permission === 'none') return false
  if (!session) return permits(evaluatePermission(permission, undefined, TRIGGER_POLICY))
  // The app's top role outranks a role list exactly as the built-in `admin` does.
  const caller =
    role === undefined
      ? SESSION_WITH_UNRESOLVED_ROLE
      : { role, adminEquivalent: app !== undefined && isAdminEquivalent(role, app) }
  return permits(evaluatePermission(permission, caller, TRIGGER_POLICY))
}

/**
 * Whether deciding any of these permissions will actually read a role.
 *
 * `'all'`, `'authenticated'` and (post-normalisation) nothing else are
 * decidable from session presence alone, so a public or merely-signed-in agent
 * costs no database query. Same shape as the bucket-file gate.
 */
const needsRole = (permissions: readonly AgentGrant[]): boolean =>
  permissions.some(
    (permission) => permission !== 'none' && classifyPermissionRung(permission) === 'roles'
  )

/**
 * Decide a BATCH of permissions for one caller, reading their role AT MOST
 * ONCE.
 *
 * This is the whole reason the batch form exists. Every permission in the batch
 * belongs to the same request and therefore the same `session.userId`, so
 * evaluating them one at a time would ask the `user` table for the same row as
 * many times as there are entries — and through a raw `Promise.all`, a
 * simultaneous pooled fan-out as wide as the app's agent list. Ten declared
 * agents is the entire ten-connection pool, which is the mechanism of a
 * production 504.
 *
 * Bounding the fan-out would be the lesser fix: N reads of one row keyed by one
 * id is not work that needs a width, it is one read written N times.
 */
const judgeAll = (
  c: Readonly<Context>,
  questions: readonly AgentQuestion[],
  app: AdminRoleResolvable | undefined
): Effect.Effect<readonly boolean[], AuthDatabaseError, AuthRepository> => {
  const session = getSessionContext(c as Context)
  const decideAll = (role: string | undefined): readonly boolean[] =>
    questions.map(
      ({ grant, agent }) =>
        decide(grant, session, role, app) &&
        !isAgentClosedTo(agent, { role, signInMethod: session?.signInMethod }, app)
    )
  return session && needsRole(questions.map((question) => question.grant))
    ? Effect.map(getUserRole(session.userId, app ?? {}), decideAll)
    : Effect.sync(() => decideAll(undefined))
}

/** The `trigger` grant an agent effectively declares, undeclared normalised. */
const triggerGrantOf = (agent: Agent): AgentGrant =>
  agent.permissions?.trigger ?? UNDECLARED_TRIGGER

/** May the caller reach this agent: its trigger grant, and what its tools ask of her. */
const reaching = (agent: Agent): AgentQuestion => ({ grant: triggerGrantOf(agent), agent })

/**
 * May this request's caller reach the agent the app declares as `name`? `false`
 * for a name it never declared, so a caller cannot tell the two apart.
 */
export const mayTriggerAgentNamed = (
  c: Readonly<Context>,
  app: App | undefined,
  name: string
): Effect.Effect<boolean, AuthDatabaseError, AuthRepository> => {
  const agent = findAgent(app, name)
  if (agent === undefined) return Effect.succeed(false)
  return Effect.map(judgeAll(c, [reaching(agent)], app), ([verdict]) => verdict === true)
}

/** The 404 an undeclared agent gets, unless `question` is answered yes. */
const refuseUnless = (
  c: Context,
  question: AgentQuestion,
  app: AdminRoleResolvable | undefined
): Effect.Effect<Response | undefined, AuthDatabaseError, AuthRepository> =>
  Effect.map(judgeAll(c, [question], app), ([verdict]) =>
    verdict === true ? undefined : agentNotFound(c)
  )

/**
 * The gate itself: a 404 refusal when the caller may not reach the agent,
 * `undefined` when the request may proceed.
 *
 * Placement is as load-bearing as existence. It must run FIRST — before the
 * inert-provider 503, before the disabled-agent 403, and before the rate and
 * budget limiters. Every one of those answers differently for a declared agent
 * than for an undeclared one, so any of them running ahead of the gate is the
 * enumeration oracle back again; and the two limiters RECORD the attempt they
 * admit, so a gate placed after them would let a refused caller burn a
 * legitimate agent's whole per-minute window — a denial of service reachable by
 * someone the gate had just refused (an AI agent perms spec measures exactly
 * that ordering).
 */
export const checkTriggerPermission = (
  c: Context,
  agent: Agent,
  app: AdminRoleResolvable | undefined
): Effect.Effect<Response | undefined, AuthDatabaseError, AuthRepository> =>
  refuseUnless(c, reaching(agent), app)

/**
 * The gate of an agent's APPROVALS routes (list, read, approve, reject): its
 * trigger grant, except for an agent no person may address
 * (`permissions.trigger: 'none'`), whose held calls are decided by
 * administrators alone (`callerAdministers`). Anyone else gets the 404 an
 * undeclared agent gets. Every other route of such an agent stays closed to every
 * person through {@link checkTriggerPermission}. The grant alone is asked here: an
 * administrator reads and rejects the calls of an agent whose tools close it to
 * her session, and approves none (`isApprovalForSomeoneElse`).
 */
export const checkApprovalsPermission = (
  c: Context,
  agent: Agent,
  app: AdminRoleResolvable | undefined
): Effect.Effect<Response | undefined, AuthDatabaseError, AuthRepository> => {
  if (triggerGrantOf(agent) !== 'none')
    return refuseUnless(c, { grant: triggerGrantOf(agent) }, app)
  const session = getSessionContext(c)
  if (session === undefined || app === undefined) return Effect.succeed(agentNotFound(c))
  return Effect.map(getUserRole(session.userId, app), (role) =>
    callerAdministers(c, role, app) ? undefined : agentNotFound(c)
  )
}

/**
 * May this request's caller reach each of these agents? One verdict per agent,
 * in order, for ONE role lookup total — see {@link judgeAll}.
 */
export const judgeAgentTriggers = (
  c: Context,
  agents: readonly Agent[],
  app: AdminRoleResolvable | undefined
): Effect.Effect<readonly boolean[], AuthDatabaseError, AuthRepository> =>
  judgeAll(c, agents.map(reaching), app)

/**
 * The gate for the agent COLLECTION (`GET /api/agents`), which names no agent
 * and so has no `trigger` grant to consult.
 *
 * Requires a session, full stop — including on a deployment that declares a
 * `trigger: 'all'` agent. `'all'` opens one agent to INVOCATION; it does not
 * open the deployment's inventory to enumeration, and the inventory is the
 * enumeration surface itself. Callers that clear this
 * gate still see only the agents they may individually trigger.
 */
export const checkAgentListPermission = (
  c: Context,
  app: AdminRoleResolvable | undefined
): Effect.Effect<Response | undefined, AuthDatabaseError, AuthRepository> =>
  refuseUnless(c, { grant: UNDECLARED_TRIGGER }, app)
